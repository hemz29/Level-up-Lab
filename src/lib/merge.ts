import type { AppState, DateKey, DaySession, LedgerEntry } from '../types';
import { computeDayPlay } from '../engine/rewards';
import { dayPlayInput } from '../store/dayRules';

type WithId = { id: string };

/** Union of two lists by id; the newer copy's version wins when both have the same record. */
function byId<T extends WithId>(newer: T[] = [], older: T[] = []): T[] {
  const seen = new Set(newer.map((x) => x.id));
  return [...newer, ...older.filter((x) => !seen.has(x.id))];
}
function recordById<T>(newer: Record<string, T> = {}, older: Record<string, T> = {}): Record<string, T> {
  return { ...older, ...newer };
}
const union = <T,>(a: T[] = [], b: T[] = []) => [...new Set([...a, ...b])];

function mergeSession(n: DaySession | undefined, o: DaySession | undefined): DaySession {
  if (!n) return o!;
  if (!o) return n;
  return {
    ...n,
    selected: n.selected.length >= o.selected.length ? n.selected : o.selected,
    blockIds: union(n.blockIds, o.blockIds),
    lightDay: n.lightDay || o.lightDay,
    recall: n.recall?.length ? n.recall : o.recall,
    recallDone: n.recallDone || o.recallDone,
    recallScore: n.recallScore ?? o.recallScore,
    reportSent: n.reportSent || o.reportSent,
    reportNote: n.reportNote ?? o.reportNote,
    briefingsDone: Math.max(n.briefingsDone, o.briefingsDone),
    swaps: n.swaps.length >= o.swaps.length ? n.swaps : o.swaps,
    gpEarned: Math.max(n.gpEarned, o.gpEarned),
  };
}

/** Play time spent: per day, keep whichever copy spent more (so minutes are never handed back twice). */
function mergeLedger(n: LedgerEntry[] = [], o: LedgerEntry[] = []): LedgerEntry[] {
  const days = new Set([...n, ...o].map((e) => e.date));
  const out: LedgerEntry[] = [];
  for (const d of days) {
    const pick = (l: LedgerEntry[]) => l.filter((e) => e.date === d && e.reason !== 'earned');
    const spentN = pick(n), spentO = pick(o);
    const total = (l: LedgerEntry[]) => l.reduce((x, e) => x + e.minutes, 0);
    out.push(...(total(spentN) <= total(spentO) ? spentN : spentO));
    const earned = [...n, ...o].filter((e) => e.date === d && e.reason === 'earned');
    if (earned.length) out.push(earned.reduce((a, b) => (b.minutes > a.minutes ? b : a)));
  }
  return out;
}

/**
 * Combine two saved copies of a child's progress without losing anything either one has:
 * finished blocks, takeaways, mistakes, drawings, songs, papers and scores are all kept.
 * Settings, plan and subjects come from the newer copy.
 */
export function mergeStates(newer: AppState, older: AppState): AppState {
  const sessions: Record<DateKey, DaySession> = {};
  for (const d of new Set([...Object.keys(newer.sessions ?? {}), ...Object.keys(older.sessions ?? {})])) {
    sessions[d] = mergeSession(newer.sessions?.[d], older.sessions?.[d]);
  }
  const blocks = recordById(newer.blocks, older.blocks);
  // a block log always belongs in its day's session, even if that day's summary was lost
  for (const b of Object.values(blocks)) {
    if (!b.completedGate) continue;
    const s = sessions[b.date];
    if (s && !s.blockIds.includes(b.id)) s.blockIds = [...s.blockIds, b.id];
  }
  const nc = newer.creature, oc = older.creature;
  const creature = !oc ? nc : !nc ? oc : { ...(nc.gp >= oc.gp ? nc : oc), name: nc.name ?? oc.name, cosmetics: union(nc.cosmetics, oc.cosmetics), customArt: { ...oc.customArt, ...nc.customArt } };
  const merged: AppState = {
    ...older,
    ...newer,
    profile: newer.profile ?? older.profile,
    sessions,
    blocks,
    takeaways: recordById(newer.takeaways, older.takeaways),
    mistakes: byId(newer.mistakes, older.mistakes),
    creature,
    ledger: mergeLedger(newer.ledger, older.ledger),
    lightTokens: { ...older.lightTokens, ...newer.lightTokens },
    weekBonusesGiven: union(newer.weekBonusesGiven, older.weekBonusesGiven),
    growthFridays: newer.growthFridays || older.growthFridays ? union(newer.growthFridays, older.growthFridays) : undefined,
    feedbackWeeks: union(newer.feedbackWeeks, older.feedbackWeeks),
    gallery: byId(newer.gallery, older.gallery),
    papers: byId(newer.papers, older.papers),
    songs: byId(newer.songs, older.songs),
    schoolPack: newer.schoolPack ?? older.schoolPack,
    customBanks: newer.customBanks || older.customBanks ? byId(newer.customBanks, older.customBanks) : undefined,
    customPapers: newer.customPapers || older.customPapers ? byId(newer.customPapers, older.customPapers) : undefined,
    roomChoice: { ...older.roomChoice, ...newer.roomChoice },
    singingBest: Math.max(newer.singingBest ?? 0, older.singingBest ?? 0) || undefined,
    chessWins: Math.max(newer.chessWins ?? 0, older.chessWins ?? 0) || undefined,
    runnerBest: Math.max(newer.runnerBest ?? 0, older.runnerBest ?? 0) || undefined,
    quizBest: Math.max(newer.quizBest ?? 0, older.quizBest ?? 0) || undefined,
  };
  // earned play time follows from the (now complete) blocks of each day
  for (const d of Object.keys(sessions)) {
    const total = computeDayPlay(dayPlayInput(merged, d)).total;
    const prevEarned = merged.ledger.find((e) => e.date === d && e.reason === 'earned')?.minutes ?? 0;
    if (total > prevEarned) {
      merged.ledger = [...merged.ledger.filter((e) => !(e.date === d && e.reason === 'earned')), { date: d, minutes: total, reason: 'earned' }];
      sessions[d] = { ...sessions[d], playEarned: total };
    }
  }
  return merged;
}

/** Same content? (used to stop two tabs echoing saves back and forth) */
export function sameState(a: AppState, b: AppState): boolean {
  return stable(a) === stable(b);
}
function stable(v: unknown): string {
  return JSON.stringify(v, (_k, x) => (x && typeof x === 'object' && !Array.isArray(x)
    ? Object.fromEntries(Object.keys(x).filter((k) => x[k] !== undefined).sort().map((k) => [k, x[k]]))
    : x));
}
