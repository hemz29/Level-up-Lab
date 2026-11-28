import { describe, expect, it } from 'vitest';
import type { AppState, BlockLog } from '../types';
import { initialState } from '../store';
import { mergeStates, sameState } from './merge';
import { blocksDone, roomsOpen } from '../store/dayRules';

const D = '2026-11-27';
const block = (id: string): BlockLog => ({ id, date: D, subjectId: 'history', minutes: 25, completedGate: true, takeawayIds: [], extra: false } as unknown as BlockLog);
const day = (ids: string[]) => ({ date: D, selected: [], blockIds: ids, lightDay: false, recallDone: false, reportSent: false, briefingsDone: 0, swaps: [], playEarned: 0, gpEarned: 0 });

describe('merging two saved copies', () => {
  it("an old copy saved later can't wipe out earlier blocks (the 2 + 1 case)", () => {
    const base = initialState();
    // the real copy: 2 blocks done this morning
    const real: AppState = { ...base, blocks: { a: block('a'), b: block('b') }, sessions: { [D]: day(['a', 'b']) } };
    // a stale tab overwrote it with no blocks, then she did 1 more block there
    const stale: AppState = { ...base, blocks: { c: block('c') }, sessions: { [D]: day(['c']) } };
    const merged = mergeStates(stale, real);
    expect(blocksDone(merged, D)).toBe(3);
    expect(merged.sessions[D].blockIds.sort()).toEqual(['a', 'b', 'c']);
    expect(roomsOpen(merged, D)).toBe(true);
    expect(merged.ledger.find((e) => e.date === D && e.reason === 'earned')?.minutes).toBeGreaterThan(0);
  });
  it('counts blocks from the logs even if the day summary lost them', () => {
    const s: AppState = { ...initialState(), blocks: { a: block('a'), b: block('b'), c: block('c') }, sessions: { [D]: day(['c']) } };
    expect(blocksDone(s, D)).toBe(3);
  });
  it('does not hand back play time that was already spent', () => {
    const base = initialState();
    const a: AppState = { ...base, ledger: [{ date: D, minutes: 15, reason: 'earned' }, ...Array(10).fill({ date: D, minutes: -1, reason: 'art' })] };
    const b: AppState = { ...base, ledger: [{ date: D, minutes: 15, reason: 'earned' }, ...Array(4).fill({ date: D, minutes: -1, reason: 'art' })] };
    const spent = mergeStates(b, a).ledger.filter((e) => e.minutes < 0).length;
    expect(spent).toBe(10);
  });
  it('is stable: merging a copy with itself changes nothing', () => {
    const s: AppState = { ...initialState(), blocks: { a: block('a') }, sessions: { [D]: day(['a']) } };
    expect(sameState(mergeStates(s, s), s)).toBe(true);
  });
});
