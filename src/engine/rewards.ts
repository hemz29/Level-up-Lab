import type { DateKey, LedgerEntry } from '../types';
import { config } from '../config';
import { diffDays } from './dates';

export interface DayPlayInput {
  plannedCount: number;
  gatedPlanned: number; // gated blocks counting toward the plan
  extraBlocks: number; // gated blocks beyond the plan
  validMistakes: number;
  recallScore: number | null; // null = no recall today
  gatePassed: boolean;
}

export interface PlayPart { label: string; minutes: number }

/**
 * Play time is a flat daily allowance (30 minutes) once the day's blocks are done, for the one room
 * chosen that day. Bonus blocks, caught mistakes and good recall still earn GP, but no extra minutes,
 * and unused minutes don't carry over to the next day.
 */
export function computeDayPlay(i: DayPlayInput): { total: number; parts: PlayPart[] } {
  const p = config.playTime;
  if (!i.gatePassed || !(i.plannedCount > 0 && i.gatedPlanned >= i.plannedCount)) return { total: 0, parts: [] };
  const total = Math.min(p.baseMinutes, p.dailyCeilingMinutes);
  return { total, parts: [{ label: "Today's blocks done", minutes: total }] };
}

/**
 * Play-time balance with expiry: minutes earned on day D can be spent on D..D+carryOverDays.
 * Spending uses the oldest minutes first.
 */
export function playBalance(ledger: LedgerEntry[], today: DateKey, carry = config.playTime.carryOverDays): number {
  const sorted = [...ledger].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : b.minutes - a.minutes));
  const buckets: { date: DateKey; left: number }[] = [];
  for (const e of sorted) {
    if (e.date > today) continue;
    if (e.minutes > 0) buckets.push({ date: e.date, left: e.minutes });
    else {
      let need = -e.minutes;
      for (const b of buckets) {
        if (need <= 0) break;
        if (diffDays(e.date, b.date) > carry) continue;
        const take = Math.min(b.left, need);
        b.left -= take;
        need -= take;
      }
    }
  }
  return buckets.filter((b) => diffDays(today, b.date) <= carry).reduce((a, b) => a + b.left, 0);
}

export function earnedOn(ledger: LedgerEntry[], date: DateKey): number {
  return ledger.filter((e) => e.date === date && e.minutes > 0).reduce((a, e) => a + e.minutes, 0);
}

export function spentOn(ledger: LedgerEntry[], date: DateKey): number {
  return -ledger.filter((e) => e.date === date && e.minutes < 0).reduce((a, e) => a + e.minutes, 0);
}
