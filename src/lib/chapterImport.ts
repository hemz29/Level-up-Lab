import type { BankQuestion, ChapterBank, QType } from '../data/questions/types';
import { generatePaper, specMarks, type PaperSpec, type QuestionSpec, type SectionSpec } from '../engine/worksheet';

/** A page to send: a shrunk photo, or a PDF sent as it is (Claude reads PDFs directly). */
export interface Photo { id: string; media_type: 'image/jpeg' | 'application/pdf'; data: string; preview: string; bytes: number; name: string }

/** Shrink a phone photo so text stays readable but uploads stay small (long side about 1568 px, JPEG). */
export async function compressPhoto(file: File, maxSide = 1568, quality = 0.72): Promise<Photo> {
  if (file.type === 'application/pdf' || /\.pdf$/i.test(file.name)) {
    const url = await new Promise<string>((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result as string); r.onerror = rej; r.readAsDataURL(file); });
    const data = url.slice(url.indexOf(',') + 1);
    return { id: Math.random().toString(36).slice(2), media_type: 'application/pdf', data, preview: '', bytes: Math.round(data.length * 0.75), name: file.name };
  }
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  const c = canvas.getContext('2d')!;
  c.fillStyle = '#fff';
  c.fillRect(0, 0, canvas.width, canvas.height);
  c.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close?.();
  const url = canvas.toDataURL('image/jpeg', quality);
  const data = url.slice(url.indexOf(',') + 1);
  return { id: Math.random().toString(36).slice(2), media_type: 'image/jpeg', data, preview: url, bytes: Math.round(data.length * 0.75), name: file.name };
}

/** Vercel accepts requests up to about 4.5 MB: keep each upload under this. */
export const MAX_UPLOAD_BYTES = 3_800_000;

/** Recompress harder until a set of photos fits in one upload. */
export async function fitPhotos(files: File[], photos: Photo[]): Promise<Photo[]> {
  let out = photos;
  for (const [side, q] of [[1400, 0.65], [1250, 0.6], [1100, 0.55]] as const) {
    if (out.reduce((a, p) => a + p.bytes, 0) <= MAX_UPLOAD_BYTES) break;
    out = await Promise.all(files.map((f) => compressPhoto(f, side, q)));
  }
  return out;
}

export const slug = (s: string) => s.toLowerCase().replace(/&/g, 'and').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'subject';

/* ---------- what Claude sends back ---------- */

export interface LayoutJson {
  subject: string; paperTitle: string; grade: number; minutes: number | null; totalMarks: number;
  numbering: 'question' | 'roman' | 'number'; instructions: string[]; notes: string;
  sections: { title: string; questions: { kind: 'pick' | 'match' | 'table' | 'picture' | 'stimulus' | 'passage'; types: QType[]; heading: string; count: number; marksEach: number }[] }[];
}

type RawQ = Record<string, unknown> & { type: QType; page?: number[]; topic?: string };
export interface BankJson { subject: string; chapterNumber: number | null; chapterTitle: string; pages: string; questions: RawQ[] }

/** The question types a layout needs, split into two groups that Claude writes side by side. */
export function typeGroups(layout: LayoutJson | null): string[][] {
  const need = new Set<string>();
  for (const s of layout?.sections ?? []) for (const q of s.questions) {
    if (q.kind === 'pick') q.types.forEach((t) => need.add(t));
    else if (q.kind === 'match' || q.kind === 'table') need.add('match');
    else need.add(q.kind);
  }
  if (!need.size) ['mcq', 'fill', 'name', 'reason', 'short', 'match', 'picture'].forEach((t) => need.add(t));
  const quick = ['mcq', 'fill', 'analogy', 'name', 'define', 'match'];
  const a = [...need].filter((t) => quick.includes(t));
  const b = [...need].filter((t) => !quick.includes(t));
  return [a, b].filter((g) => g.length);
}

export function toPaper(layout: LayoutJson, subjectId: string): PaperSpec & { forSubject: string } {
  const sections: SectionSpec[] = layout.sections.map((s) => ({
    title: s.title,
    questions: s.questions.filter((q) => q.count > 0).map((q): QuestionSpec => {
      // the paper's marks win over a question's own (e.g. half-mark MCQs, 1-mark reasons)
      if (q.kind === 'passage' || (q.kind === 'pick' && q.types.length === 1 && q.types[0] === 'passage')) return { kind: 'passage', heading: q.heading, count: q.kind === 'pick' ? 1 : q.count, marksEach: q.kind === 'pick' ? q.count * q.marksEach : q.marksEach };
      // a 1-mark difference asks for one point (often on a stated basis, e.g. "(Function)")
      if (q.kind === 'pick') return { kind: 'pick', types: q.types.length ? q.types : ['short'], heading: q.heading, count: q.count, marksEach: q.marksEach, anyMarks: true, onePoint: q.types.includes('difference') && q.marksEach <= 1 ? true : undefined };
      if (q.kind === 'picture') return { kind: 'picture', heading: q.heading, count: q.count, marksEach: q.marksEach, anyMarks: true };
      return { kind: q.kind, heading: q.heading, count: q.count, marksEach: q.marksEach };
    }),
  }));
  return {
    id: `school-${subjectId}`, forSubject: subjectId, title: layout.paperTitle || 'School paper',
    minutes: layout.minutes, answerSpace: true, sections, numbering: layout.numbering,
    instructions: layout.instructions?.length ? layout.instructions : undefined,
  };
}

/** Page as Claude wrote it: [31], [31, 32], 31 or "31". */
const page = (raw?: unknown): number | number[] => {
  const list = (Array.isArray(raw) ? raw : [raw]).map(Number).filter((n) => Number.isFinite(n) && n > 0);
  return list.length > 1 ? list : list[0] ?? 0;
};
/** A pair as {left, right} / {a, b} or as a two-item list. */
const pair = (p: unknown, k1: string, k2: string): [string, string] => (Array.isArray(p) ? [String(p[0] ?? ''), String(p[1] ?? '')] : [String((p as Record<string, unknown>)?.[k1] ?? ''), String((p as Record<string, unknown>)?.[k2] ?? '')]);

/** Check and convert one question; anything malformed is dropped rather than printed. */
function toQuestion(r: RawQ, i: number): BankQuestion | null {
  const base = { id: `q${i + 1}`, page: page(r.page), topic: typeof r.topic === 'string' && r.topic ? r.topic : undefined };
  const s = (k: string) => (typeof r[k] === 'string' ? (r[k] as string).trim() : '');
  const parts = (k: string) => (Array.isArray(r[k]) ? (r[k] as Record<string, unknown>[]) : []);
  switch (r.type) {
    case 'mcq': {
      const o = Array.isArray(r.options) ? (r.options as string[]).map(String) : [];
      const c = Number(r.correct);
      return o.length === 4 && c >= 0 && c <= 3 && s('q') ? { ...base, type: 'mcq', q: s('q'), options: o as [string, string, string, string], correct: c as 0 | 1 | 2 | 3 } : null;
    }
    case 'fill': return s('q').includes('___') && s('answer') ? { ...base, type: 'fill', q: s('q'), answer: s('answer') } : null;
    case 'analogy': return s('q').includes('___') && s('answer') ? { ...base, type: 'analogy', q: s('q'), answer: s('answer') } : null;
    case 'name': return s('q') && s('answer') ? { ...base, type: 'name', q: s('q'), answer: s('answer') } : null;
    case 'define': return s('term') && s('answer') ? { ...base, type: 'define', term: s('term'), answer: s('answer') } : null;
    case 'reason': return s('q') && s('answer') ? { ...base, type: 'reason', q: s('q'), answer: s('answer') } : null;
    case 'match': {
      const pairs = parts('pairs').map((p) => pair(p, 'left', 'right')).filter((p) => p[0] && p[1]);
      return pairs.length >= 3 ? { ...base, type: 'match', q: s('q'), left: s('left') || 'Column A', right: s('right') || 'Column B', pairs } : null;
    }
    case 'difference': {
      const rows = parts('rows').map((p) => pair(p, 'a', 'b')).filter((p) => p[0] && p[1]);
      return s('a') && s('b') && rows.length ? { ...base, type: 'difference', a: s('a'), b: s('b'), rows } : null;
    }
    case 'short': { const m = Number(r.marks); return s('q') && s('answer') && [1, 2, 3].includes(m) ? { ...base, type: 'short', q: s('q'), answer: s('answer'), marks: m as 1 | 2 | 3 } : null; }
    case 'long': { const m = Number(r.marks); return s('q') && s('answer') && [4, 5].includes(m) ? { ...base, type: 'long', q: s('q'), answer: s('answer'), marks: m as 4 | 5 } : null; }
    case 'passage': {
      const ps = parts('parts').map((p) => ({ q: String(p.q ?? ''), answer: String(p.answer ?? ''), marks: Number(p.marks) || 1 })).filter((p) => p.q);
      return s('text') && ps.length ? { ...base, type: 'passage', text: s('text'), parts: ps } : null;
    }
    case 'picture': {
      const ps = parts('parts').map((p) => ({ q: String(p.q ?? ''), answer: String(p.answer ?? ''), marks: Number(p.marks) || 1 })).filter((p) => p.q);
      const box4 = (b: unknown) => (Array.isArray(b) && b.length === 4 && b.every((x) => Number.isFinite(Number(x))) ? b.map((x) => Math.max(0, Math.min(1000, Number(x)))) as [number, number, number, number] : null);
      const dbox = box4(r.box);
      const photo = Number(r.photo);
      const crop = dbox && photo >= 1 && dbox[2] - dbox[0] > 20 && dbox[3] - dbox[1] > 20
        ? { photo, box: dbox, labels: (Array.isArray(r.labels) ? (r.labels as Record<string, unknown>[]) : []).map((l) => ({ n: Number(l.n), box: box4(l.box) })).filter((l): l is { n: number; box: [number, number, number, number] } => !!l.box && l.n > 0) }
        : undefined;
      return s('scene') && ps.length ? { ...base, type: 'picture', scene: s('scene'), parts: ps, ...(crop ? { crop } : {}) } : null;
    }
    case 'stimulus': {
      const bars = parts('bars').map((b) => ({ label: String(b.label ?? ''), value: Number(b.value) })).filter((b) => b.label && Number.isFinite(b.value));
      const ps = parts('parts').map((p) => ({ q: String(p.q ?? ''), answer: String(p.answer ?? '') })).filter((p) => p.q);
      return s('title') && bars.length >= 2 && ps.length ? { ...base, type: 'stimulus', title: s('title'), yLabel: s('yLabel'), bars, parts: ps } : null;
    }
    default: return null;
  }
}

export function toBank(parts: BankJson[], subjectId: string, subjectName: string, grade: number): ChapterBank {
  const first = parts[0];
  const raw = parts.flatMap((p) => p.questions ?? []);
  const questions = raw.map(toQuestion).filter((q): q is BankQuestion => !!q).map((q, i) => ({ ...q, id: `q${i + 1}` }));
  const n = first?.chapterNumber;
  const title = first?.chapterTitle?.trim() || 'New chapter';
  return {
    id: `custom-${subjectId}-${Date.now().toString(36)}`,
    subjectId, subject: subjectName, grade,
    chapter: n ? `Ch ${n} · ${title}` : title,
    pages: (first?.pages ?? '').replace(/^pp?\.\s*/i, ''),
    questions, mapFeatures: [],
  };
}

export const TYPE_LABEL: Record<QType, string> = {
  mcq: 'Multiple choice', fill: 'Fill in the blanks', analogy: 'Analogies', name: 'Name the following', define: 'Define', match: 'Match the following',
  reason: 'Give reasons', difference: 'Differences', short: 'Short answers', long: 'Long answers', passage: 'Passage', stimulus: 'Chart questions', picture: 'Picture / diagram study',
};

/** One line describing a question, for the review screen. */
export function questionLine(q: BankQuestion): { text: string; answer: string } {
  switch (q.type) {
    case 'mcq': return { text: `${q.q}  (a) ${q.options[0]} (b) ${q.options[1]} (c) ${q.options[2]} (d) ${q.options[3]}`, answer: `(${'abcd'[q.correct]}) ${q.options[q.correct]}` };
    case 'define': return { text: `Define: ${q.term}`, answer: q.answer };
    case 'match': return { text: `${q.q || 'Match'}: ${q.pairs.map((p) => p[0]).join(', ')}`, answer: q.pairs.map((p) => `${p[0]} – ${p[1]}`).join('; ') };
    case 'difference': return { text: `Differentiate between ${q.a} and ${q.b}`, answer: q.rows.map((r) => `${r[0]} | ${r[1]}`).join('; ') };
    case 'passage': return { text: `${q.text.slice(0, 140)}…`, answer: q.parts.map((p) => p.answer).join('; ') };
    case 'picture': return { text: `[${q.scene}] ${q.parts.map((p) => p.q).join(' / ')}`, answer: q.parts.map((p) => p.answer).join('; ') };
    case 'stimulus': return { text: `${q.title}: ${q.parts.map((p) => p.q).join(' / ')}`, answer: q.parts.map((p) => p.answer).join('; ') };
    case 'short': case 'long': return { text: `${q.q} [${q.marks}]`, answer: q.answer };
    default: return { text: q.q, answer: q.answer };
  }
}

/** Sections of the school paper that this chapter can't fill yet, with the question types they need. */
export function shortfall(spec: PaperSpec, bank: ChapterBank | ChapterBank[]): { heading: string; types: string[]; have: number; need: number }[] {
  const paper = generatePaper(spec, Array.isArray(bank) ? bank : [bank], 1);
  const got = new Map<string, number>();
  for (const q of paper.sections.flatMap((s) => s.questions)) got.set(q.heading, (got.get(q.heading) ?? 0) + q.marks);
  const out: { heading: string; types: string[]; have: number; need: number }[] = [];
  for (const q of spec.sections.flatMap((s) => s.questions)) {
    const need = specMarks(q);
    const have = [...got.entries()].find(([h]) => h === q.heading || h.startsWith(`${q.heading} `))?.[1] ?? 0;
    if (have >= need) continue;
    const types = q.kind === 'pick' ? q.types : q.kind === 'match' || q.kind === 'table' ? ['match'] : q.kind === 'structured' || q.kind === 'map' ? [] : [q.kind];
    out.push({ heading: q.heading, types, have, need });
  }
  return out;
}

/** Add questions Claude wrote later (a top-up) to a saved chapter, keeping ids unique. */
export function extendBank(bank: ChapterBank, extra: BankJson): ChapterBank {
  const more = toBank([extra], bank.subjectId, bank.subject, bank.grade).questions;
  const start = bank.questions.length;
  return { ...bank, questions: [...bank.questions, ...more.map((q, i) => ({ ...q, id: `q${start + i + 1}` }))] };
}

/** A saved chapter as plain text (questions with answers), the source for a top-up. */
export function bankAsText(bank: ChapterBank): string {
  return `${bank.subject} · ${bank.chapter}\n` + bank.questions.map((q) => { const l = questionLine(q); return `- ${l.text} → ${l.answer}`; }).join('\n');
}
