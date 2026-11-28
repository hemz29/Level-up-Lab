import { describe, expect, it } from 'vitest';
import { TOPICS, TRIVIA } from './trivia';

describe('quiz corner trivia', () => {
  it('has plenty of questions for every topic', () => {
    for (const t of TOPICS) expect(TRIVIA.filter((x) => x.t === t.id).length).toBeGreaterThanOrEqual(30);
  });
  it('every question has four different options and no question repeats', () => {
    for (const x of TRIVIA) expect(new Set(x.a.map((o) => o.toLowerCase())).size).toBe(4);
    expect(new Set(TRIVIA.map((x) => x.q)).size).toBe(TRIVIA.length);
  });
});
