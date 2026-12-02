import type { ChapterBank } from './types';

/** Built-in chapters for every family: none. Each family's chapters come from their own uploads. */
export const BANKS: ChapterBank[] = [];

/** Built-in chapters plus the family's own (made from photos). */
export function allBanks(custom: ChapterBank[] = []): ChapterBank[] {
  return [...BANKS, ...custom];
}

export function banksBySubject(custom: ChapterBank[] = []): { subjectId: string; subject: string; banks: ChapterBank[] }[] {
  const out = new Map<string, { subjectId: string; subject: string; banks: ChapterBank[] }>();
  for (const b of allBanks(custom)) {
    if (!out.has(b.subjectId)) out.set(b.subjectId, { subjectId: b.subjectId, subject: b.subject, banks: [] });
    out.get(b.subjectId)!.banks.push(b);
  }
  return [...out.values()];
}
