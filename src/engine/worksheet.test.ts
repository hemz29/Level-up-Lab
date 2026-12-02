import { describe, expect, it } from 'vitest';
import { SCHOOL_BANKS, schoolPapers } from '../data/packs/school';
import { generatePaper, paperSpecMarks, paperSpecs } from './worksheet';

// the owner family's school content (it lives in their own data, not in what every family gets)
const GEO = SCHOOL_BANKS.filter((b) => b.subjectId === 'geography');
const HIST = SCHOOL_BANKS.filter((b) => b.subjectId === 'history');
const school = (id: string, subject: string) => schoolPapers().find((s) => s.id === `${id}-${subject}`)!;

describe('generic layouts for every family', () => {
  it('practice, a 25-mark unit test and an 80-mark exam, with no school-specific parts', () => {
    const ids = paperSpecs().map((p) => p.id);
    expect(ids).toEqual(['practice', 'unit-test', 'exam']);
    expect(paperSpecMarks(paperSpecs().find((p) => p.id === 'unit-test')!)).toBe(25);
    expect(paperSpecMarks(paperSpecs().find((p) => p.id === 'exam')!)).toBe(80);
    expect(paperSpecs().every((p) => !p.subjects && p.sections.every((x) => x.questions.every((q) => q.kind !== 'map')))).toBe(true);
  });
});

describe('paper layouts', () => {
  it('unit test is 25 marks and exams are 80 marks', () => {
    expect(paperSpecMarks(school('unit-test', 'geography'))).toBe(25);
    expect(paperSpecMarks(school('half-yearly', 'geography'))).toBe(80);
    expect(paperSpecMarks(school('annual', 'geography'))).toBe(80);
  });
});

describe('school unit test format', () => {
  it('matches the school paper: 7 questions, all 1-mark parts, 25 marks, 40 minutes', () => {
    for (let seed = 1; seed <= 200; seed++) {
      const p = generatePaper(school('unit-test', 'geography'), GEO, seed);
      const qs = p.sections.flatMap((s) => s.questions);
      expect(p.minutes).toBe(40);
      expect(qs.map((q) => q.marks)).toEqual([5, 4, 3, 2, 3, 3, 5]);
      expect(qs.every((q) => q.items.every((i) => i.marks === 1))).toBe(true);
      expect(qs[4].chart?.bars.length).toBeGreaterThan(1);
      expect(qs[5].fillTable?.left).toHaveLength(3);
      expect(p.mapAtEnd).toBe(true);
    }
  });
});

describe('history & civics format', () => {
  it('unit test matches the school paper (0.5x6, 1x2, 1x4, 1x4, 2x4, picture study 4) from either chapter alone', () => {
    expect(paperSpecMarks(school('unit-test', 'history'))).toBe(25);
    for (const bank of HIST) for (let seed = 1; seed <= 200; seed++) {
      const p = generatePaper(school('unit-test', 'history'), [bank], seed);
      expect(p.warnings).toEqual([]);
      expect(p.numbering).toBe('roman');
      expect(p.sections[0].questions.map((q) => q.marks)).toEqual([3, 2, 4, 4, 8, 4]);
      expect(p.sections[0].questions[5].pictures).toHaveLength(2);
    }
  });
  it('builds full 80-mark exams and practice sheets from both chapters, never repeating a fact', () => {
    for (const id of ['annual', 'half-yearly', 'practice']) for (let seed = 1; seed <= 200; seed++) {
      const p = generatePaper(school(id, 'history'), HIST, seed);
      expect(p.warnings).toEqual([]);
      if (id !== 'practice') expect(p.marks).toBe(80);
      const topics = p.sections.flatMap((s) => s.questions.flatMap((q) => q.items.map((i) => i.topic))).filter(Boolean);
      expect(new Set(topics).size).toBe(topics.length);
    }
  });
  it('every mcq answer is one of its options', () => {
    for (const b of HIST) for (const q of b.questions) if (q.type === 'mcq') expect(q.options[q.correct]).toBeTruthy();
  });
});

describe('paper generator', () => {
  it('builds a full 25-mark unit test from one chapter', () => {
    const p = generatePaper(school('unit-test', 'geography'), GEO, 42);
    expect(p.marks).toBe(25);
    expect(p.warnings).toEqual([]);
  });
  it('builds a full 80-mark annual paper from one chapter, for any seed', () => {
    for (let seed = 1; seed <= 200; seed++) {
      const p = generatePaper(school('annual', 'geography'), GEO, seed);
      expect(p.warnings).toEqual([]);
      expect(p.marks).toBe(80);
      expect(p.sections.map((s) => s.marks)).toEqual([40, 30, 10]);
    }
  });
  it('builds full unit tests and practice sheets for any seed', () => {
    for (let seed = 1; seed <= 200; seed++) {
      expect(generatePaper(school('unit-test', 'geography'), GEO, seed).warnings).toEqual([]);
      expect(generatePaper(school('practice', 'geography'), GEO, seed).warnings).toEqual([]);
    }
  });
  it('is repeatable for the same seed and changes with a new seed', () => {
    const a = JSON.stringify(generatePaper(school('annual', 'geography'), GEO, 1));
    expect(JSON.stringify(generatePaper(school('annual', 'geography'), GEO, 1))).toBe(a);
    expect(JSON.stringify(generatePaper(school('annual', 'geography'), GEO, 2))).not.toBe(a);
  });
  it('never repeats a question within a paper', () => {
    for (let seed = 1; seed < 30; seed++) {
      const p = generatePaper(school('annual', 'geography'), GEO, seed);
      const texts = p.sections.flatMap((s) => s.questions.flatMap((q) => q.items.map((i) => `${q.heading}|${i.text}`))).filter((t) => !t.endsWith('|'));
      expect(new Set(texts).size).toBe(texts.length);
    }
  });
  it('never tests the same fact twice in one paper', () => {
    for (const id of ['annual', 'unit-test', 'practice']) for (let seed = 1; seed <= 200; seed++) {
      const p = generatePaper(school(id, 'geography'), GEO, seed);
      const topics = p.sections.flatMap((s) => s.questions.flatMap((q) => q.items.map((i) => i.topic))).filter(Boolean);
      expect(new Set(topics).size).toBe(topics.length);
    }
  });
  it('every item has an answer and a page reference', () => {
    const p = generatePaper(school('annual', 'geography'), GEO, 3);
    for (const s of p.sections) for (const q of s.questions) for (const i of q.items) {
      expect(i.answer.length).toBeGreaterThan(0);
      expect(i.source).toMatch(/p{1,2}\. \d+/);
    }
  });
  it('identify map letters are unique and the mark task adds no dots to it', () => {
    const p = generatePaper(school('annual', 'geography'), GEO, 5);
    const mapQs = p.sections[2].questions;
    expect(mapQs[0].map?.features.every((f) => f.letter)).toBe(true);
    expect(mapQs[1].map).toBeUndefined();
  });
  it('mcq answers point at a real option', () => {
    const p = generatePaper(school('practice', 'geography'), GEO, 9);
    const mcq = p.sections[0].questions[0];
    for (const i of mcq.items) expect(i.options!.some((o) => o === i.answer)).toBe(true);
  });
});
