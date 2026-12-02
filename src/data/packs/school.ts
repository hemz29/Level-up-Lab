/**
 * The owner family's school content: written from Raaga's own textbooks, portions list and sample papers.
 * It is NOT part of what other families get. It is added to a child's own data (their uploaded chapters
 * and paper formats) only for the owner account (ADMIN_EMAILS), once, so it behaves exactly like content
 * the family uploaded themselves. Other families upload their own (Parent → Add a chapter).
 */
import type { ChapterBank } from '../questions/types';
import type { PaperSpec, SectionSpec } from '../../engine/worksheet';
import type { PortionsTemplate } from '../templates';
import { ch7SouthAmerica } from '../questions/geography/ch7-south-america';
import { ch7Magadha } from '../questions/history/ch7-magadha';
import { ch10RuralLsg } from '../questions/history/ch10-rural-lsg';
import schoolPapersJson from './school-papers.json';
import g6NovDec2026 from './g6-nov-dec-2026.json';

export const SCHOOL_PACK_VERSION = '2026-12-v1';

export const SCHOOL_BANKS: ChapterBank[] = [ch7SouthAmerica, ch7Magadha, ch10RuralLsg];

export const SCHOOL_TEMPLATES: PortionsTemplate[] = [g6NovDec2026 as PortionsTemplate];

type RawSpec = Omit<PaperSpec, 'sections' | 'subjects'> & { sections: SectionSpec[] | string; subjects?: Record<string, Partial<Omit<RawSpec, 'subjects' | 'id'>>> };

/** The school's paper formats, one per paper type and subject (ids like "unit-test-history"). */
export function schoolPapers(): (PaperSpec & { forSubject: string })[] {
  const cfg = schoolPapersJson as unknown as { layouts: Record<string, SectionSpec[]>; papers: RawSpec[] };
  const sections = (x: SectionSpec[] | string | undefined, fallback: SectionSpec[]) => (typeof x === 'string' ? cfg.layouts[x.slice(1)] : x ?? fallback);
  const out: (PaperSpec & { forSubject: string })[] = [];
  for (const p of cfg.papers) {
    const { subjects, ...base } = p;
    const baseSections = sections(p.sections, []);
    // the default layout of each paper type follows the school's Geography paper
    out.push({ ...(base as PaperSpec), sections: baseSections, id: `${p.id}-geography`, forSubject: 'geography' });
    for (const [subjectId, o] of Object.entries(subjects ?? {})) {
      out.push({ ...(base as PaperSpec), ...(o as Partial<PaperSpec>), sections: sections(o.sections as SectionSpec[] | string | undefined, baseSections), id: `${p.id}-${subjectId}`, forSubject: subjectId });
    }
  }
  return out;
}

/** A child who already uses this school content (Raaga, from before it moved out of the shared app). */
export function usesSchoolContent(s: { subjects: { id: string; chapters: { id: string }[] }[]; papers?: { bankIds: string[] }[] }): boolean {
  const bankIds = new Set(SCHOOL_BANKS.map((b) => b.id));
  const templateIds = new Set(SCHOOL_TEMPLATES.map((t) => t.id));
  const ids = new Set(s.subjects.map((x) => x.id));
  return s.subjects.some((x) => x.chapters.some((c) => [...templateIds].some((t) => c.id.startsWith(`${t}-`))))
    || (s.papers ?? []).some((p) => p.bankIds.some((b) => bankIds.has(b)))
    || (['history', 'geography', 'english-lang', 'english-lit'].every((x) => ids.has(x)));
}
