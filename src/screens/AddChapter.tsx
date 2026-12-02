import { useEffect, useMemo, useRef, useState } from 'react';
import QRCode from 'qrcode';
import { useStore } from '../store';
import { banksBySubject } from '../data/questions';
import type { BankQuestion, ChapterBank, QType } from '../data/questions/types';
import { paperSpecMarks, type PaperSpec } from '../engine/worksheet';
import { authHeader } from '../lib/supabase';
import {
  compressPhoto, fitPhotos, MAX_UPLOAD_BYTES, questionLine, shortfall, slug, toBank, toPaper, typeGroups, TYPE_LABEL,
  type BankJson, type LayoutJson, type Photo,
} from '../lib/chapterImport';
import { play } from '../lib/sound';
import { cutDiagram } from '../lib/diagram';
import { storeImage } from '../lib/sync';
import { uid } from '../engine/planner';
import { paperSpecs, resolveSpec } from '../engine/worksheet';
import { DiagramImg } from '../components/PaperView';
import type { Screen } from '../App';

type Status = 'pick' | 'working' | 'review' | 'saved' | 'review-portions' | 'done';
/** What the family is adding: a chapter (with an optional sample paper), only a sample paper, or a portions list. */
type Mode = 'chapter' | 'paper' | 'portions';
type PortionsList = { name: string; chapters: { number: number | null; title: string }[] }[];
interface Shots { files: File[]; photos: Photo[] }
const NEW = '__new__';

/** A photo the phone sent; it waits in file storage and is passed to Claude by id. */
interface Remote { id: string; kind: 'chapter' | 'paper'; media_type: string; created_at: string }

async function call<T>(body: Record<string, unknown>, pin: string, path = '/api/generate-chapter'): Promise<T> {
  const res = await fetch(path, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(await authHeader()), ...(pin ? { 'x-generator-pin': pin } : {}) },
    body: JSON.stringify(body),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json.error ?? (res.status === 413 ? 'The photos are too big to send in one go. Use fewer pages.' : res.status === 504 ? 'This took too long. Try fewer pages at a time.' : `Server said ${res.status}`));
  return json as T;
}

function PhotoPicker({ label, hint, shots, onChange, remote, onRemoveRemote, previews }: { label: string; hint: string; shots: Shots; onChange: (s: Shots) => void; remote: Remote[]; onRemoveRemote: (id: string) => void; previews: Record<string, string> }) {
  const camera = useRef<HTMLInputElement>(null);
  const gallery = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const add = async (list: FileList | null) => {
    if (!list?.length) return;
    setBusy(true);
    const files = [...list];
    const photos = await Promise.all(files.map((f) => compressPhoto(f)));
    onChange({ files: [...shots.files, ...files], photos: [...shots.photos, ...photos] });
    setBusy(false);
  };
  const remove = (i: number) => onChange({ files: shots.files.filter((_, k) => k !== i), photos: shots.photos.filter((_, k) => k !== i) });
  return (
    <div className="card stack">
      <h2>{label}</h2>
      <p className="muted small">{hint}</p>
      <div className="row wrap">
        <button className="btn primary" onClick={() => camera.current?.click()} disabled={busy}>📷 Take a photo</button>
        <button className="btn" onClick={() => gallery.current?.click()} disabled={busy}>🖼️ Choose photos or PDF</button>
        <input ref={camera} type="file" accept="image/*" capture="environment" hidden onChange={(e) => { void add(e.target.files); e.target.value = ''; }} />
        <input ref={gallery} type="file" accept="image/*,application/pdf" multiple hidden onChange={(e) => { void add(e.target.files); e.target.value = ''; }} />
        {busy && <span className="muted small">Adding…</span>}
      </div>
      {shots.photos.length + remote.length > 0 && (
        <div className="shot-grid">
          {remote.map((r, i) => (
            <figure key={r.id} className="shot">
              {previews[r.id] ? <img src={previews[r.id]} alt={`Phone photo ${i + 1}`} /> : <div className="shot-pdf" title="Sent from your phone">{r.media_type === 'application/pdf' ? '📄' : '📱'}<span>from phone</span></div>}
              <figcaption>{i + 1}</figcaption>
              <button className="shot-x" aria-label={`Remove phone photo ${i + 1}`} onClick={() => onRemoveRemote(r.id)}>×</button>
            </figure>
          ))}
          {shots.photos.map((p, i) => (
            <figure key={p.id} className="shot">
              {p.preview ? <img src={p.preview} alt={`Photo ${i + 1}`} /> : <div className="shot-pdf" title={p.name}>📄<span>{p.name}</span></div>}
              <figcaption>{remote.length + i + 1}</figcaption>
              <button className="shot-x" aria-label={`Remove photo ${i + 1}`} onClick={() => remove(i)}>×</button>
            </figure>
          ))}
        </div>
      )}
    </div>
  );
}

export function AddChapter({ go }: { go: (s: Screen) => void }) {
  const s = useStore();
  const subjects = useMemo(() => banksBySubject(s.customBanks), [s.customBanks]);
  const [chapter, setChapter] = useState<Shots>({ files: [], photos: [] });
  const [paper, setPaper] = useState<Shots>({ files: [], photos: [] });
  const [subjectId, setSubjectId] = useState<string>(NEW);
  const [newSubject, setNewSubject] = useState('');
  const [grade, setGrade] = useState(6);
  const pin = '';
  const [status, setStatus] = useState<Status>('pick');
  const [mode, setMode] = useState<Mode>(() => { try { const m = sessionStorage.getItem('lul-add-mode'); sessionStorage.removeItem('lul-add-mode'); return m === 'paper' || m === 'portions' ? m : 'chapter'; } catch { return 'chapter'; } });
  const [portions, setPortions] = useState<PortionsList>([]);
  const [doneMsg, setDoneMsg] = useState('');
  const [step, setStep] = useState('');
  const [err, setErr] = useState('');
  const [bank, setBank] = useState<ChapterBank | null>(null);
  const [spec, setSpec] = useState<(PaperSpec & { forSubject: string }) | null>(null);
  // the paper this chapter must fill: from the photo, or the subject's saved school format
  const [checkSpec, setCheckSpec] = useState<PaperSpec | null>(null);
  const [showAnswers, setShowAnswers] = useState(false);
  const started = useRef(0);
  const [, tick] = useState(0);
  // phone pairing: a QR code whose link lets the phone send photos here. The link is remembered,
  // so reloading this page (e.g. when an app update arrives) keeps the photos already sent.
  const [token, setTokenState] = useState(() => {
    try {
      const t = localStorage.getItem('lul-snap-token') ?? '';
      return Number(t.split('.')[1]) > Date.now() + 10 * 60_000 ? t : '';
    } catch { return ''; }
  });
  const setToken = (t: string) => { setTokenState(t); try { if (t) localStorage.setItem('lul-snap-token', t); else localStorage.removeItem('lul-snap-token'); } catch { /* ignore */ } };
  const [qr, setQr] = useState('');
  const [pairErr, setPairErr] = useState('');
  const [diagrams, setDiagrams] = useState<boolean | null>(null);
  const [session, setSession] = useState<Remote[]>([]);
  // photos sent under an earlier link, offered back so nothing has to be photographed again
  const [waiting, setWaiting] = useState<Remote[]>([]);
  const [adopted, setAdopted] = useState<Remote[]>([]);
  const remote = [...adopted, ...session.filter((r) => !adopted.some((a) => a.id === r.id))];
  const remoteChapter = remote.filter((r) => r.kind === 'chapter');
  // phone photos kept in Blob storage can be read back: shown here, and diagrams cut out of them
  const [bytes, setBytes] = useState<Record<string, { media_type: string; data: string }>>({});
  const previews = Object.fromEntries(Object.entries(bytes).filter(([, b]) => b.media_type.startsWith('image/')).map(([id, b]) => [id, `data:${b.media_type};base64,${b.data}`]));
  const asked = useRef(new Set<string>());
  useEffect(() => {
    for (const r of remote) {
      if (!r.id.startsWith('blob:') || asked.current.has(r.id) || r.media_type === 'application/pdf') continue;
      asked.current.add(r.id);
      void call<{ media_type: string; data: string }>({ action: 'get', token, id: r.id }, pin, '/api/snap')
        .then((b) => setBytes((x) => ({ ...x, [r.id]: b })))
        .catch(() => asked.current.delete(r.id));
    }
  }, [remote.map((r) => r.id).join(), token]); // eslint-disable-line react-hooks/exhaustive-deps
  const remotePaper = remote.filter((r) => r.kind === 'paper');
  const sid = token.split('.')[0];

  useEffect(() => {
    if (status !== 'pick' || token) return;
    let gone = false;
    call<{ token: string }>({ action: 'start' }, pin, '/api/snap')
      .then(({ token: t }) => { if (!gone) { setToken(t); setPairErr(''); } })
      .catch((e) => { if (!gone) setPairErr((e as Error).message); });
    return () => { gone = true; };
  }, [status, token, pin]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!token) { setQr(''); return; }
    void QRCode.toDataURL(`${window.location.origin}/snap?t=${encodeURIComponent(token)}`, { margin: 1, width: 360 }).then(setQr);
  }, [token]);

  useEffect(() => {
    if (!token || status !== 'pick') return;
    let gone = false;
    const poll = () => call<{ files: Remote[]; diagrams?: boolean }>({ action: 'list', token }, pin, '/api/snap')
      .then((r) => { if (!gone) { setSession(r.files); setDiagrams(r.diagrams ?? null); } })
      .catch(() => undefined);
    void poll();
    const t = setInterval(poll, 3000);
    return () => { gone = true; clearInterval(t); };
  }, [token, status, pin]);

  useEffect(() => {
    if (!sid || status !== 'pick') return;
    let gone = false;
    call<{ files: (Remote & { sid: string })[] }>({ action: 'recover' }, pin, '/api/snap')
      .then((r) => { if (!gone) setWaiting(r.files.filter((f) => f.sid !== sid && !adopted.some((a) => a.id === f.id))); })
      .catch(() => undefined);
    return () => { gone = true; };
  }, [sid, status]); // eslint-disable-line react-hooks/exhaustive-deps

  const removeRemote = (id: string) => {
    if (adopted.some((a) => a.id === id)) {
      setAdopted((xs) => xs.filter((x) => x.id !== id));
      void call({ action: 'purge', ids: [id] }, pin, '/api/snap').catch(() => undefined);
      return;
    }
    setSession((xs) => xs.filter((x) => x.id !== id));
    void call({ action: 'delete', token, ids: [id] }, pin, '/api/snap').catch(() => undefined);
  };

  useEffect(() => {
    if (status !== 'working') return;
    const t = setInterval(() => tick((x) => x + 1), 1000);
    let lock: { release(): Promise<void> } | null = null;
    (navigator as Navigator & { wakeLock?: { request(t: 'screen'): Promise<{ release(): Promise<void> }> } }).wakeLock?.request('screen').then((l) => { lock = l; }).catch(() => undefined);
    return () => { clearInterval(t); void lock?.release(); };
  }, [status]);

  const subjectName = subjectId === NEW ? newSubject.trim() : subjects.find((x) => x.subjectId === subjectId)?.subject ?? '';
  // add diagrams (with images) to a chapter that was saved before, instead of making a new one
  const [target, setTarget] = useState('');
  const existing = (s.customBanks ?? []).filter((b) => b.subjectId === subjectId);
  const targetBank = existing.find((b) => b.id === target);
  /** The paper this subject's chapters must fill: read from a photo, or built in for the subject. */
  const subjectSpec = (sid: string): PaperSpec | null => {
    const own = (s.customPapers ?? []).find((p) => p.forSubject === sid);
    const built = paperSpecs().find((p) => p.id === 'unit-test' && p.subjects?.[sid]);
    return built ? resolveSpec(built, sid) : own ?? null;
  };
  const allRemote = [...remoteChapter, ...remotePaper];
  const canGo = mode === 'portions' ? chapter.photos.length + paper.photos.length + allRemote.length > 0
    : mode === 'paper' ? paper.photos.length + remotePaper.length > 0 && !!subjectName
      : chapter.photos.length + remoteChapter.length > 0 && !!subjectName;
  const fromPhone = (rs: Remote[]) => rs.map((r) => ({ media_type: r.media_type, file_id: r.id }));

  /** The phone's photos have done their job: remove them from storage. */
  const clearPhonePhotos = () => {
    if (token) void call({ action: 'delete', token }, pin, '/api/snap').catch(() => undefined);
    if (adopted.length) void call({ action: 'purge', ids: adopted.map((a) => a.id) }, pin, '/api/snap').catch(() => undefined);
    setToken(''); setSession([]); setAdopted([]);
  };
  const resetPick = () => { setChapter({ files: [], photos: [] }); setPaper({ files: [], photos: [] }); setBank(null); setSpec(null); setPortions([]); setStatus('pick'); };

  /** Only a sample paper: read its layout and save it as this subject's paper format. */
  const makePaper = async () => {
    setErr(''); setStatus('working'); started.current = Date.now();
    try {
      setStep('Reading the question paper…');
      const photos = await fitPhotos(paper.files, paper.photos);
      const layout = (await call<{ layout: LayoutJson }>({ step: 'layout', images: [...fromPhone(remotePaper), ...photos.map(({ media_type, data }) => ({ media_type, data }))] }, pin)).layout;
      const sid = subjectId === NEW ? slug(subjectName) : subjectId;
      const f = toPaper(layout, sid);
      s.addPaperFormat(f);
      clearPhonePhotos();
      setDoneMsg(`Saved "${f.title}" (${paperSpecMarks(f)} marks) as ${subjectName}'s paper format. Worksheets for ${subjectName} now use it.`);
      setStatus('done');
      play('sparkle');
    } catch (e) { setErr((e as Error).message); setStatus('pick'); }
  };

  /** A portions list or contents page: read the subjects and chapters, then check them before saving. */
  const makePortions = async () => {
    setErr(''); setStatus('working'); started.current = Date.now();
    try {
      setStep('Reading the portions list…');
      const local = await fitPhotos([...chapter.files, ...paper.files], [...chapter.photos, ...paper.photos]);
      const r = await call<{ portions: { subjects: PortionsList } }>({ step: 'portions', images: [...fromPhone(allRemote), ...local.map(({ media_type, data }) => ({ media_type, data }))] }, pin);
      const list = (r.portions.subjects ?? []).map((x) => ({ name: String(x.name ?? '').trim(), chapters: (x.chapters ?? []).filter((c) => c && String(c.title ?? '').trim()).map((c) => ({ number: typeof c.number === 'number' ? c.number : null, title: String(c.title).trim() })) })).filter((x) => x.name && x.chapters.length);
      if (!list.length) throw new Error('No subjects or chapters could be read. Try clearer photos of the list.');
      setPortions(list);
      setStatus('review-portions');
      play('unlock');
    } catch (e) { setErr((e as Error).message); setStatus('pick'); }
  };

  const make = async () => {
    setErr(''); setStatus('working'); started.current = Date.now();
    try {
      const sid = subjectId === NEW ? slug(subjectName) : subjectId;
      let layout: LayoutJson | null = null;
      if (!targetBank && (paper.photos.length || remotePaper.length)) {
        setStep('Reading the question paper…');
        const photos = await fitPhotos(paper.files, paper.photos);
        layout = (await call<{ layout: LayoutJson }>({ step: 'layout', images: [...fromPhone(remotePaper), ...photos.map(({ media_type, data }) => ({ media_type, data }))] }, pin)).layout;
        if (layout.grade) setGrade(layout.grade);
      }
      const photos = await fitPhotos(chapter.files, chapter.photos);
      if (photos.reduce((a, p) => a + p.bytes, 0) > MAX_UPLOAD_BYTES) throw new Error('That is a lot of pages for one go. Split the chapter into two halves and add each one.');
      setStep('Writing questions from the chapter… (usually 1–3 minutes)');
      const groups = targetBank ? [['picture']] : typeGroups(layout);
      const images = [...fromPhone(remoteChapter), ...photos.map(({ media_type, data }) => ({ media_type, data }))];
      const parts = await Promise.all(groups.map((types) => call<{ bank: BankJson }>({ step: 'questions', images, types, layout, subject: subjectName, grade: layout?.grade ?? grade }, pin).then((r) => r.bank)));
      let b = toBank(parts, sid, subjectName, layout?.grade ?? grade);
      if (!b.questions.length) throw new Error('No usable questions came back. Try clearer photos.');
      const paperSpec = layout ? toPaper(layout, sid) : subjectSpec(sid);
      // make sure every section of the school paper can be filled; if not, ask for more of what's missing
      const gaps = paperSpec && !targetBank ? shortfall(paperSpec, b) : [];
      const missing = [...new Set(gaps.flatMap((g) => g.types))];
      if (missing.length) {
        setStep(`Writing a few more questions for: ${gaps.map((g) => g.heading.replace(/[:.]$/, '')).join(', ')}…`);
        const extra = await call<{ bank: BankJson }>({ step: 'questions', images, types: missing, layout: layout ?? paperSpec, subject: subjectName, grade: layout?.grade ?? grade }, pin).then((r) => r.bank).catch(() => null);
        if (extra) b = { ...toBank([...parts, extra], sid, subjectName, layout?.grade ?? grade), id: b.id };
      }
      // cut each diagram out of the photo it is in (photos are numbered in the order they were sent)
      const sources = [...remoteChapter.map((r) => bytes[r.id] ?? null), ...photos.map((p) => (p.media_type === 'application/pdf' ? null : { media_type: p.media_type, data: p.data }))];
      if (b.questions.some((q) => q.type === 'picture' && q.crop)) setStep('Cutting the diagrams out of your photos…');
      const cut = await Promise.all(b.questions.map(async (q) => {
        if (q.type !== 'picture' || !q.crop) return q;
        const { crop, ...rest } = q;
        let src = sources[crop.photo - 1];
        const r = remoteChapter[crop.photo - 1];
        if (!src && r?.id.startsWith('blob:')) src = await call<{ media_type: string; data: string }>({ action: 'get', token, id: r.id }, pin, '/api/snap').catch(() => null);
        if (!src) return rest;
        try {
          const id = uid('diagram');
          await storeImage(id, await cutDiagram(src, crop));
          return { ...rest, image: `img:${id}` };
        } catch { return rest; }
      }));
      b = { ...b, questions: cut };
      if (targetBank) {
        // new diagram questions replace the old described-only ones
        const withImages = b.questions.filter((q) => q.type === 'picture' && q.image);
        const keep = targetBank.questions.filter((q) => !(q.type === 'picture' && !q.image && withImages.length));
        b = { ...targetBank, questions: [...keep, ...b.questions.map((q, i) => ({ ...q, id: `d${Date.now().toString(36)}${i}` }))] };
      }
      setBank(b);
      setSpec(layout ? toPaper(layout, sid) : null);
      setCheckSpec(paperSpec);
      setStatus('review');
      play('unlock');
    } catch (e) {
      setErr((e as Error).message);
      setStatus('pick');
    }
  };

  const drop = (id: string) => setBank((b) => (b ? { ...b, questions: b.questions.filter((q) => q.id !== id) } : b));
  const save = () => {
    if (!bank) return;
    s.addCustomChapter(bank, spec ?? undefined);
    clearPhonePhotos();
    try { sessionStorage.setItem('lul-ws-subject', bank.subjectId); } catch { /* ignore */ }
    setStatus('saved');
    play('sparkle');
  };

  if (status === 'saved' && bank) {
    return (
      <div className="page">
        <div className="card narrow center stack">
          <h1>✅ Chapter added</h1>
          <p><strong>{bank.chapter}</strong> ({bank.subject}) has {bank.questions.length} questions{spec ? `, and papers can now be made in the "${spec.title}" format` : ''}.</p>
          <div className="row center-row wrap">
            <button className="btn primary big" onClick={() => go('worksheets')}>Make a worksheet</button>
            <button className="btn" onClick={resetPick}>Add another chapter</button>
          </div>
        </div>
      </div>
    );
  }

  if (status === 'done') {
    return (
      <div className="page">
        <div className="card narrow center stack">
          <h1>✅ Saved</h1>
          <p>{doneMsg}</p>
          <div className="row center-row wrap">
            <button className="btn primary big" onClick={() => go(mode === 'portions' ? 'plan' : 'worksheets')}>{mode === 'portions' ? 'See the plan' : 'Make a worksheet'}</button>
            <button className="btn" onClick={resetPick}>Add something else</button>
          </div>
        </div>
      </div>
    );
  }

  if (status === 'review-portions') {
    const total = portions.reduce((a, x) => a + x.chapters.length, 0);
    const savePortions = () => {
      s.applyPortions(portions);
      clearPhonePhotos();
      setDoneMsg(`Added ${portions.length} subject${portions.length === 1 ? '' : 's'} and ${total} chapters to the portions, and drafted a new plan from today. Edit anything in Plan → 1. Subjects & exams.`);
      setStatus('done');
      play('sparkle');
    };
    return (
      <div className="page">
        <h1>Check the portions</h1>
        <div className="card stack">
          <p>{portions.length} subject{portions.length === 1 ? '' : 's'} · {total} chapters. Listed chapters become "in portion"; other chapters of these subjects are marked out. Subjects not listed here stay as they are.</p>
          <div className="row wrap">
            <button className="btn primary big" onClick={savePortions} disabled={!total}>Save portions</button>
            <button className="btn ghost" onClick={() => setStatus('pick')}>Back</button>
          </div>
        </div>
        {portions.map((sub, si) => (
          <div key={si} className="card">
            <div className="row between wrap">
              <input className="portions-subject" value={sub.name} aria-label="Subject name" onChange={(e) => setPortions((p) => p.map((x, k) => (k === si ? { ...x, name: e.target.value } : x)))} />
              <button className="btn ghost small" onClick={() => setPortions((p) => p.filter((_, k) => k !== si))}>Remove subject</button>
            </div>
            <ol className="review-list">
              {sub.chapters.map((c, ci) => (
                <li key={ci}>
                  <span className="grow">{c.number ? `Ch ${c.number} · ` : ''}{c.title}</span>
                  <button className="btn ghost small" aria-label={`Remove ${c.title}`} onClick={() => setPortions((p) => p.map((x, k) => (k === si ? { ...x, chapters: x.chapters.filter((_, j) => j !== ci) } : x)))}>Remove</button>
                </li>
              ))}
            </ol>
          </div>
        ))}
      </div>
    );
  }

  if (status === 'review' && bank) {
    const byType = new Map<QType, BankQuestion[]>();
    for (const q of bank.questions) byType.set(q.type, [...(byType.get(q.type) ?? []), q]);
    return (
      <div className="page">
        <h1>Check the questions</h1>
        <div className="card stack">
          <p><strong>{bank.chapter}</strong> · {bank.subject} · {bank.questions.length} questions{bank.pages ? ` · pp. ${bank.pages}` : ''}</p>
          {spec
            ? <p className="small">Paper format: <strong>{spec.title}</strong>, {paperSpecMarks(spec)} marks, {spec.sections.reduce((a, x) => a + x.questions.length, 0)} questions. {spec.sections.flatMap((x) => x.questions.map((q) => q.heading)).join(' · ')}</p>
            : <p className="small muted">No question paper photo, so this chapter uses the app's standard Practice and Unit Test layouts.</p>}
          {checkSpec && (() => {
            const gaps = shortfall(checkSpec, bank);
            return gaps.length
              ? <p className="error small">⚠️ Not enough questions yet for a full {paperSpecMarks(checkSpec)}-mark paper: {gaps.map((g) => `${g.heading.replace(/[:.]$/, '')} (${g.have} of ${g.need} marks)`).join('; ')}. Add the pages that cover these and make the chapter again.</p>
              : <p className="small"><strong>✓ Enough questions for a full {paperSpecMarks(checkSpec)}-mark paper</strong> (and many different versions of it).</p>;
          })()}
          <p className="small muted">Remove anything that looks wrong, then save. Raaga never sees this screen.</p>
          <div className="row wrap">
            <label className="switch small"><input type="checkbox" checked={showAnswers} onChange={(e) => setShowAnswers(e.target.checked)} /> Show answers</label>
            <button className="btn primary big" onClick={save}>Save chapter</button>
            <button className="btn ghost" onClick={() => setStatus('pick')}>Back</button>
          </div>
        </div>
        {[...byType.entries()].map(([type, qs]) => (
          <div key={type} className="card">
            <h3>{TYPE_LABEL[type]} <span className="muted small">({qs.length})</span></h3>
            <ol className="review-list">
              {qs.map((q) => {
                const l = questionLine(q);
                return (
                  <li key={q.id}>
                    <div className="grow">
                      {q.type === 'picture' && q.image && <DiagramImg src={q.image} alt={q.scene} className="review-diagram" />}
                      <div>{l.text}</div>
                      {showAnswers && <div className="small answer">✓ {l.answer}</div>}
                    </div>
                    <button className="btn ghost small" aria-label="Remove this question" onClick={() => drop(q.id)}>Remove</button>
                  </li>
                );
              })}
            </ol>
          </div>
        ))}
        <div className="row"><button className="btn primary big" onClick={save}>Save chapter</button></div>
      </div>
    );
  }

  const secs = Math.round((Date.now() - started.current) / 1000);
  return (
    <div className="page">
      <div className="row between wrap">
        <h1>Add a chapter</h1>
        <button className="btn ghost" onClick={() => go('parent')}>Back</button>
      </div>
      <div className="seg add-modes" role="tablist" aria-label="What are you adding?">
        {([['chapter', '📖 A chapter'], ['paper', '📝 A sample paper'], ['portions', '🗂️ Portions / syllabus']] as [Mode, string][]).map(([m, label]) => (
          <button key={m} role="tab" aria-selected={mode === m} className={mode === m ? 'on' : ''} onClick={() => { setMode(m); setErr(''); }}>{label}</button>
        ))}
      </div>
      <p className="muted">{mode === 'chapter' ? 'Photograph a textbook chapter (and, optionally, a school question paper). Claude writes a question bank and copies the paper\'s format; you check it before it\'s saved.'
        : mode === 'paper' ? 'Photograph or upload a school question paper for one subject. Worksheets for that subject will copy its sections, headings and marks.'
          : 'Photograph or upload the school\'s portions list for an exam, or a textbook\'s contents page. Claude reads the subjects and chapters; you check them, then they become the portions and a new plan is drafted.'}</p>

      {status === 'working' ? (
        <div className="card center stack">
          <div className="spinner" aria-hidden="true" />
          <h2>{step}</h2>
          <p className="muted">{secs}s · Keep this screen open.</p>
        </div>
      ) : (
        <>
          {mode !== 'portions' && <div className="card stack">
            <h2>Subject</h2>
            <div className="row wrap">
              <select value={subjectId} onChange={(e) => setSubjectId(e.target.value)} aria-label="Subject">
                {subjects.map((x) => <option key={x.subjectId} value={x.subjectId}>{x.subject}</option>)}
                <option value={NEW}>New subject…</option>
              </select>
              {subjectId === NEW && <input value={newSubject} onChange={(e) => setNewSubject(e.target.value)} placeholder="e.g. Biology" maxLength={40} aria-label="New subject name" />}
              {mode === 'chapter' && existing.length > 0 && (
                <select value={target} onChange={(e) => setTarget(e.target.value)} aria-label="New chapter or add diagrams">
                  <option value="">New chapter</option>
                  {existing.map((b) => <option key={b.id} value={b.id}>Add diagrams to: {b.chapter}</option>)}
                </select>
              )}
              <label className="row small">Grade <input type="number" min={1} max={12} value={grade} onChange={(e) => setGrade(+e.target.value || 6)} style={{ width: 64 }} /></label>
            </div>
          </div>}
          {waiting.length > 0 && (
            <div className="card hint-card row wrap">
              <span className="grow">📱 <strong>{waiting.length} photo{waiting.length === 1 ? '' : 's'}</strong> your phone sent earlier ({waiting.filter((w) => w.kind === 'chapter').length} chapter, {waiting.filter((w) => w.kind === 'paper').length} paper, from {new Date(waiting[0].created_at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}) are still waiting.</span>
              <button className="btn primary" onClick={() => { setAdopted((a) => [...a, ...waiting]); setWaiting([]); }}>Use them</button>
              <button className="btn ghost" onClick={() => { void call({ action: 'purge', ids: waiting.map((w) => w.id) }, pin, '/api/snap').catch(() => undefined); setWaiting([]); }}>Delete them</button>
            </div>
          )}
          <div className="card qr-card">
            <div className="qr-row">
              {qr ? <img src={qr} alt="QR code: scan with your phone to take photos" className="qr" width={170} height={170} />
                : <div className="qr qr-wait">{pairErr ? '⚠️' : '…'}</div>}
              <div className="stack">
                <h2>📱 Take the photos with your phone</h2>
                <p>Scan this with your phone's camera. It opens a camera page (no sign-in): choose <strong>Chapter pages</strong> or <strong>Question paper</strong> and snap away. Each photo appears below within a few seconds.</p>
                {pairErr && <p className="error small">{pairErr}</p>}
                {diagrams !== null && <p className="small">{diagrams ? '✓ Diagrams from phone photos: on' : 'Diagrams from phone photos: off (connect a Vercel Blob store to switch them on)'}</p>}
                <p className="small muted">The link works for 2 hours. Already on your phone? Use the buttons below instead.</p>
              </div>
            </div>
          </div>
          {mode === 'portions' && <PhotoPicker label="Portions list or contents page" hint="Every page of the list. From the phone, either tab (Chapter pages or Question paper) works." shots={chapter} onChange={setChapter} remote={allRemote} onRemoveRemote={removeRemote} previews={previews} />}
          {mode === 'chapter' && <PhotoPicker label="1. Chapter pages" hint="Every page of the chapter, including the exercises at the end. Hold the phone flat over the page, in good light." shots={chapter} onChange={setChapter} remote={remoteChapter} onRemoveRemote={removeRemote} previews={previews} />}
          {mode === 'paper' && <PhotoPicker label="Sample question paper" hint="All pages of one school test paper for this subject (photos or a PDF)." shots={paper} onChange={setPaper} remote={remotePaper} onRemoveRemote={removeRemote} previews={previews} />}
          {mode === 'chapter' && !targetBank && <PhotoPicker label="2. Question paper (optional)" hint="All pages of a school test paper for this subject. Worksheets will copy its sections, headings and marks. Skip it if this subject already has its format, or to use the usual layouts." shots={paper} onChange={setPaper} remote={remotePaper} onRemoveRemote={removeRemote} previews={previews} />}
          {err && <p className="error">{err}</p>}
          <div className="row wrap">
            <button className="btn primary big" disabled={!canGo} onClick={mode === 'paper' ? makePaper : mode === 'portions' ? makePortions : make}>{mode === 'paper' ? '✨ Read the paper format' : mode === 'portions' ? '✨ Read the portions' : '✨ Make questions'}</button>
            <span className="muted small">{chapter.photos.length + remoteChapter.length} chapter photo{chapter.photos.length + remoteChapter.length === 1 ? '' : 's'}{paper.photos.length + remotePaper.length ? `, ${paper.photos.length + remotePaper.length} paper photo${paper.photos.length + remotePaper.length === 1 ? '' : 's'}` : ''}. {mode === 'chapter' ? 'Uses a little of your Anthropic credit (roughly $0.50–0.80 a chapter).' : 'Uses a few cents of your Anthropic credit.'}</span>
          </div>
        </>
      )}
    </div>
  );
}
