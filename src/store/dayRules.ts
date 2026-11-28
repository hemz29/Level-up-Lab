import type { AppState, DateKey } from '../types';
import { config } from '../config';
import { addDays, weekday } from '../engine/dates';
import { isValidMistakeNote } from '../engine/insights';
import { recallScore } from '../engine/recall';
import type { DayPlayInput } from '../engine/rewards';

/** Blocks needed before rooms open today: 3 normally (config), 1 on a light day. */
export function blocksRequired(s: AppState, date: DateKey): number {
  return s.sessions[date]?.lightDay ? 1 : config.blocks.roomsAfterBlocks;
}

/** Finished blocks for the day, counted from the block logs themselves (not the day summary, which can be lost). */
export function blocksDone(s: AppState, date: DateKey): number {
  return Object.values(s.blocks).filter((b) => b.date === date && b.completedGate).length;
}

/** Rooms open once the required blocks are finished and logged. */
export function roomsOpen(s: AppState, date: DateKey): boolean {
  return blocksDone(s, date) >= blocksRequired(s, date) && s.activeBlock?.phase !== 'log';
}

/** Inputs for the play-time scale: base time for the required blocks, bonuses on top. */
export function dayPlayInput(s: AppState, date: DateKey): DayPlayInput {
  const session = s.sessions[date];
  const done = blocksDone(s, date);
  const required = blocksRequired(s, date);
  return {
    plannedCount: required,
    gatedPlanned: Math.min(done, required),
    extraBlocks: Math.max(0, done - required),
    validMistakes: s.mistakes.filter((m) => m.date === date && isValidMistakeNote(m.note)).length,
    recallScore: session?.recallDone && session.recall?.length ? recallScore(session.recall) : null,
    gatePassed: roomsOpen(s, date),
  };
}

/* ---------- Friday growth: finish the day's blocks 3 days in a row and the creature grows a stage ---------- */

export const STREAK_FOR_GROWTH = 3;
const fullDay = (s: AppState, d: DateKey) => blocksDone(s, d) > 0 && blocksDone(s, d) >= blocksRequired(s, d);

/** The Friday that closes the growth week a date belongs to (Saturday to Friday). */
export function growthFriday(d: DateKey): DateKey {
  return addDays(d, (4 - weekday(d) + 7) % 7);
}

/** Longest run of full days in the week ending on `friday`, counting only days up to `today`. */
export function weekStreak(s: AppState, friday: DateKey, today: DateKey): number {
  let best = 0, run = 0;
  for (let i = 6; i >= 0; i--) {
    const d = addDays(friday, -i);
    if (d > today) break;
    run = fullDay(s, d) ? run + 1 : 0;
    best = Math.max(best, run);
  }
  return best;
}

/** The Friday whose growth is due now (most recent Friday up to today), if earned and not yet given. */
export function growthDue(s: AppState, today: DateKey): DateKey | null {
  const friday = addDays(today, -((weekday(today) - 4 + 7) % 7));
  if ((s.growthFridays ?? []).includes(friday)) return null;
  return weekStreak(s, friday, today) >= STREAK_FOR_GROWTH ? friday : null;
}
