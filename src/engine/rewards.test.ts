import { describe, expect, it } from 'vitest';
import { computeDayPlay, playBalance } from './rewards';

describe('play time: a flat 30 minutes a day', () => {
  const base = { plannedCount: 3, gatedPlanned: 3, extraBlocks: 0, validMistakes: 0, recallScore: null, gatePassed: true };
  it('gives nothing when the blocks are not done', () => {
    expect(computeDayPlay({ ...base, gatePassed: false }).total).toBe(0);
    expect(computeDayPlay({ ...base, gatedPlanned: 2 }).total).toBe(0);
  });
  it('gives 30 minutes once the blocks are done', () => {
    expect(computeDayPlay(base).total).toBe(30);
  });
  it('never more than 30, whatever bonuses were earned', () => {
    expect(computeDayPlay({ ...base, extraBlocks: 1, validMistakes: 2, recallScore: 0.9 }).total).toBe(30);
  });
});

describe('play balance', () => {
  it("doesn't carry unused minutes into the next day", () => {
    const ledger = [{ date: '2026-10-01', minutes: 30, reason: 'earned' }];
    expect(playBalance(ledger, '2026-10-01')).toBe(30);
    expect(playBalance(ledger, '2026-10-02')).toBe(0);
  });
  it('counts down as minutes are spent', () => {
    const ledger = [{ date: '2026-10-01', minutes: 30, reason: 'earned' }, ...Array(12).fill({ date: '2026-10-01', minutes: -1, reason: 'quiz' })];
    expect(playBalance(ledger, '2026-10-01')).toBe(18);
  });
  it('still supports carry-over if it is ever switched back on', () => {
    const ledger = [{ date: '2026-10-01', minutes: 20, reason: 'earned' }];
    expect(playBalance(ledger, '2026-10-02', 1)).toBe(20);
    expect(playBalance(ledger, '2026-10-03', 1)).toBe(0);
  });
});
