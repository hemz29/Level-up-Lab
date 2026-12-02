import { describe, expect, it } from 'vitest';
import { shortfall, toBank, toPaper, typeGroups, type BankJson, type LayoutJson } from './chapterImport';
import { generatePaper, paperSpecMarks } from '../engine/worksheet';
import { schoolPapers } from '../data/packs/school';

// the layout of a Grade 6 Biology Unit Test (25 marks), as the layout step describes it
const layout: LayoutJson = {
  subject: 'Biology', paperTitle: 'Unit Test 2', grade: 6, minutes: 40, totalMarks: 25, numbering: 'number', notes: '',
  instructions: ['Answers to this paper must be written on the answer sheet provided separately.', 'The intended marks for questions or parts of questions are given in the brackets ( ).'],
  sections: [
    { title: 'SECTION A (15 Marks)', questions: [
      { kind: 'pick', types: ['mcq'], heading: 'Choose the correct option:', count: 10, marksEach: 0.5 },
      { kind: 'pick', types: ['name'], heading: 'Name the following.', count: 5, marksEach: 1 },
      { kind: 'pick', types: ['analogy'], heading: 'Complete the following analogies:', count: 5, marksEach: 1 },
    ] },
    { title: 'SECTION B (10 marks)', questions: [
      { kind: 'pick', types: ['difference'], heading: 'Differentiate between the following terms.', count: 2, marksEach: 1 },
      { kind: 'pick', types: ['reason'], heading: 'Give reasons for the following.', count: 2, marksEach: 1 },
      { kind: 'picture', types: [], heading: 'Study the diagrams given below and answer the following questions.', count: 2, marksEach: 2 },
      { kind: 'pick', types: ['passage'], heading: 'Case study:', count: 2, marksEach: 1 },
    ] },
  ],
};

const n = (k: number, f: (i: number) => Record<string, unknown>) => Array.from({ length: k }, (_, i) => f(i)) as BankJson["questions"];
const objective: BankJson = {
  subject: 'Biology', chapterNumber: 3, chapterTitle: 'The Cell', pages: 'pp. 30–44',
  questions: [
    ...n(30, (i) => ({ type: 'mcq', q: `Which organelle ${i}?`, options: ['A', 'B', 'C', 'D'], correct: i % 4, page: [31], topic: `m${i}` })),
    { type: 'mcq', q: 'Bad mcq with three options', options: ['A', 'B', 'C'], correct: 0, page: [31], topic: 'bad' },
    ...n(15, (i) => ({ type: 'name', q: `Name part ${i}.`, answer: `Part ${i}`, page: [32], topic: `n${i}` })),
    ...n(15, (i) => ({ type: 'analogy', q: `Thing ${i} : place :: other : _____`, answer: `Ans ${i}`, page: [33], topic: `a${i}` })),
  ],
};
const written: BankJson = {
  subject: 'Biology', chapterNumber: 3, chapterTitle: 'The Cell', pages: 'pp. 30–44',
  questions: [
    ...n(6, (i) => ({ type: 'difference', a: `prokaryote ${i}`, b: `eukaryote ${i} (Definition)`, rows: [{ a: 'no nucleus', b: 'has nucleus' }], page: [34], topic: `d${i}` })),
    ...n(6, (i) => ({ type: 'reason', q: `Why ${i}?`, answer: `Because ${i}`, page: [35], topic: `r${i}` })),
    ...n(6, (i) => ({ type: 'picture', scene: `A cell with parts 1 and 2 (${i})`, parts: [{ q: 'Label 1 and 2', answer: 'x, y', marks: 1 }, { q: 'Function of 2', answer: 'z', marks: 1 }], page: [36], topic: `p${i}` })),
    ...n(3, (i) => ({ type: 'passage', text: `Ravi looked at a slide ${i}.`, parts: [{ q: 'Which cell?', answer: 'Plant cell', marks: 1 }, { q: 'Vacuole function?', answer: 'Storage', marks: 1 }], page: [37], topic: `c${i}` })),
  ],
};

describe('a chapter made from photos', () => {
  it('splits the paper\'s question types into two groups written side by side', () => {
    const [a, b] = typeGroups(layout);
    expect(a.sort()).toEqual(['analogy', 'mcq', 'name']);
    expect(b.sort()).toEqual(['difference', 'passage', 'picture', 'reason']);
  });

  it('prints a 25-mark paper in the school\'s exact layout', () => {
    const spec = toPaper(layout, 'biology');
    expect(paperSpecMarks(spec)).toBe(25);
    const bank = toBank([objective, written], 'biology', 'Biology', 6);
    expect(bank.chapter).toBe('Ch 3 · The Cell');
    expect(bank.questions.some((q) => q.type === 'mcq' && q.q.startsWith('Bad'))).toBe(false); // malformed questions are dropped
    const paper = generatePaper(spec, [bank], 42);
    expect(paper.warnings).toEqual([]);
    expect(paper.marks).toBe(25);
    expect(paper.numbering).toBe('number');
    const qs = paper.sections.flatMap((s) => s.questions);
    expect(qs.map((q) => q.heading)).toEqual(layout.sections.flatMap((s) => s.questions.map((q) => q.heading)));
    expect(qs.map((q) => q.marks)).toEqual([5, 5, 5, 2, 2, 4, 2]);
    expect(qs[0].items.every((i) => i.marks === 0.5)).toBe(true);
    expect(qs[3].items[0].table?.length).toBe(2); // one-point difference
    expect(qs[6].passage).toContain('Ravi');
  });

  it('keeps questions written slightly differently (no strict template)', () => {
    const loose = { subject: 'Biology', chapterNumber: 3, chapterTitle: 'The Cell', pages: '30-44', questions: [
      { type: 'name', q: 'Name the powerhouse of the cell.', answer: 'Mitochondria', page: 31 },
      { type: 'match', q: '', left: 'Organelle', right: 'Job', pairs: [['Nucleus', 'control'], ['Lysosome', 'digestion'], ['Ribosome', 'proteins']], page: '32' },
      { type: 'difference', a: 'plant cell', b: 'animal cell', rows: [['has a cell wall', 'no cell wall']], page: [33, 34] },
    ] } as unknown as BankJson;
    const bank = toBank([loose], 'biology', 'Biology', 6);
    expect(bank.questions.map((q) => q.type)).toEqual(['name', 'match', 'difference']);
    expect(bank.questions.map((q) => q.page)).toEqual([31, 32, [33, 34]]);
  });

  it('says whether a chapter can fill the whole 25-mark paper', () => {
    const spec = toPaper(layout, 'biology');
    expect(shortfall(spec, toBank([objective, written], 'biology', 'Biology', 6))).toEqual([]);
    const noDiagrams = { ...written, questions: written.questions.filter((q) => q.type !== 'picture') };
    const gaps = shortfall(spec, toBank([objective, noDiagrams], 'biology', 'Biology', 6));
    expect(gaps).toEqual([{ heading: 'Study the diagrams given below and answer the following questions.', types: ['picture'], have: 0, need: 4 }]);
  });

  it("the owner's Biology Unit Test format is the school's 25-mark sample paper", () => {
    const spec = schoolPapers().find((p) => p.id === 'unit-test-biology')!;
    expect(paperSpecMarks(spec)).toBe(25);
    expect(spec.numbering).toBe('number');
    const paper = generatePaper(spec, [toBank([objective, written], 'biology', 'Biology', 6)], 7);
    expect(paper.warnings).toEqual([]);
    expect(paper.marks).toBe(25);
    expect(paper.sections.flatMap((x) => x.questions).map((q) => q.marks)).toEqual([5, 5, 5, 2, 2, 4, 2]);
  });
});
