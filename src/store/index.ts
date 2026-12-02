import { SCHOOL_BANKS, SCHOOL_PACK_VERSION, SCHOOL_TEMPLATES, schoolPapers } from '../data/packs/school';
import type { ChapterBank } from '../data/questions/types';
import type { PaperSpec } from '../engine/worksheet';
import { create } from 'zustand';
import type {
  SavedSong,
  Exam,
  SubjectKind,
  SavedPaper,
  AppState, BlockLog, DateKey, DaySession, PlannedBlock, PortionStatus, RecallRating, StageId, Subject, Takeaway, WorldId,
} from '../types';
import seed from '../data/subjects.json';
import { config } from '../config';
import { todayKey, weekStart, addDays } from '../engine/dates';
import { autoSpread, moveBlock as moveBlockPure, uid } from '../engine/planner';
import { initialDue, schedule, selectRecall, toRecallItem, recallScore } from '../engine/recall';
import { computeDayPlay } from '../engine/rewards';
import { stageFor, stageIndex } from '../engine/creature';
import { isValidMistakeNote } from '../engine/insights';
import { applyExams, guessKind, nextColor } from '../engine/curriculum';
import { dayPlayInput, growthDue } from './dayRules';
import { nextStage } from '../engine/creature';
import { subjectsFromTemplate, TEMPLATES } from '../data/templates';

export function seedSubjects(): Subject[] {
  return seed.subjects.map((s) => ({
    id: s.id, name: s.name, kind: s.kind as Subject['kind'], color: s.color,
    chapters: (s.chapters as Omit<Subject['chapters'][number], 'subjectId' | 'portionStatus' | 'doneDates'>[]).map((c) => ({ ...c, subjectId: s.id, portionStatus: 'out' as PortionStatus, doneDates: [] })),
  }));
}

export function initialState(): AppState {
  // profile and activeBlock are listed explicitly so a reset (zustand merges state) really clears them
  return {
    version: 1,
    profile: undefined,
    activeBlock: undefined,
    subjects: seedSubjects(),
    plan: { days: {} },
    sessions: {},
    blocks: {},
    takeaways: {},
    mistakes: [],
    creature: { gp: 0, stage: 'egg', traits: {}, cosmetics: [], customArt: {} },
    ledger: [],
    settings: { muted: false, paused: false, pausedDays: [], examWeekLightDay: 'normal', chaptersReviewed: seed.reviewed },
    lightTokens: {},
    weekBonusesGiven: [],
    swapStreak: {},
    gallery: [],
    feedbackWeeks: [],
    papers: [],
    exams: [],
    songs: [],
    roomChoice: {},
  };
}

export interface SubmitBlockInput {
  takeaways: { text: string; ownQuestion?: string; ownAnswer?: string }[];
  exerciseTypes: string[];
  exerciseNote?: string;
}

interface Actions {
  setupProfile(name: string, world: WorldId, parentLabel: string): void;
  setWorld(world: WorldId): void;
  setParentLabel(label: string): void;
  setPortion(chapterId: string, status: PortionStatus): void;
  setTestDate(subjectId: string | 'global', date?: DateKey): void;
  regeneratePlan(): void;
  movePlannedBlock(blockId: string, from: DateKey, to: DateKey): void;
  removePlannedBlock(date: DateKey, blockId: string): void;
  addPlannedBlock(date: DateKey, block: Omit<PlannedBlock, 'id'>): void;
  startSession(selected: PlannedBlock[], lightDay: boolean, swaps: { from: string; to: string }[]): void;
  beginBlock(planned: PlannedBlock, extra: boolean): void;
  finishBriefing(completed: boolean): void;
  pauseBlock(): void;
  resumeBlock(): void;
  finishFocus(): void;
  abandonBlock(): void;
  submitBlock(input: SubmitBlockInput): void;
  endBreak(): void;
  logMistake(subjectId: string, category: string, note: string): void;
  prepareRecall(): void;
  rateRecall(index: number, rating: RecallRating): void;
  completeRecall(): void;
  spendPlay(minutes: number, reason: string): void;
  markReportSent(date: DateKey, note?: string): void;
  setReportNote(date: DateKey, note: string): void;
  setMuted(m: boolean): void;
  setPinHash(hash?: string): void;
  setPaused(p: boolean): void;
  setExamWeekLightDay(v: 'normal' | 'half' | 'off'): void;
  setChaptersReviewed(v: boolean): void;
  updateChapter(subjectId: string, chapterId: string, patch: { title?: string; weight?: number }): void;
  addChapter(subjectId: string, title: string): void;
  deleteChapter(subjectId: string, chapterId: string): void;
  renameSubject(subjectId: string, name: string): void;
  addSubject(name: string): string;
  deleteSubject(subjectId: string): void;
  setSubjectKind(subjectId: string, kind: SubjectKind): void;
  addChapters(subjectId: string, titles: string[], mode: 'append' | 'replace'): void;
  clearAllSubjects(): void;
  saveExam(exam: Omit<Exam, 'id'> & { id?: string }): void;
  deleteExam(id: string): void;
  loadTemplate(templateId: string): void;
  nameCreature(name: string): void;
  ackCelebration(): void;
  setCustomArt(stage: StageId, imageId?: string): void;
  addGalleryItem(id: string): void;
  addSong(song: SavedSong): void;
  renameSong(id: string, title: string): void;
  removeSong(id: string): void;
  recordSingingScore(score: number): void;
  recordChessWin(level: string): void;
  recordRunnerScore(score: number): void;
  recordQuizStreak(streak: number): void;
  togglePin(id: string): void;
  removeGalleryItem(id: string): void;
  markFeedback(weekStart: DateKey): void;
  savePaper(p: Omit<SavedPaper, 'id' | 'createdAt'>): string;
  markPrinted(id: string): void;
  addCustomChapter(bank: ChapterBank, paper?: PaperSpec & { forSubject: string }): void;
  importSchoolPack(): void;
  applyPortions(list: { name: string; chapters: { number: number | null; title: string }[] }[]): void;
  addPaperFormat(paper: PaperSpec & { forSubject: string }): void;
  removeCustomBank(id: string): void;
  setPaperScore(id: string, score?: number): void;
  removePaper(id: string): void;
  setSchoolName(name: string): void;
  dailyHousekeeping(): void;
  chooseRoom(roomId: string): void;
  replaceAll(s: AppState): void;
  resetAll(): void;
}

export type Store = AppState & Actions & { hydrated: boolean };

const emptySession = (date: DateKey): DaySession => ({
  date, selected: [], blockIds: [], lightDay: false, recallDone: false, reportSent: false, briefingsDone: 0, swaps: [], playEarned: 0, gpEarned: 0,
});

/** Add GP (to total, today's session and optionally a subject trait); handles hatch/evolution celebrations. */
function withGp(s: AppState, gp: number, subjectId?: string): Partial<AppState> {
  const today = todayKey();
  const creature = { ...s.creature, gp: s.creature.gp + gp, traits: { ...s.creature.traits } };
  if (subjectId) creature.traits[subjectId] = (creature.traits[subjectId] ?? 0) + gp;
  const gatedTotal = Object.values(s.blocks).filter((b) => b.completedGate).length;
  const newStage = stageFor(creature.gp, gatedTotal);
  if (stageIndex(newStage) > stageIndex(creature.stage)) {
    creature.pendingCelebration = creature.stage === 'egg' ? 'hatch' : newStage;
    if (creature.stage === 'egg') creature.hatchedAt = new Date().toISOString();
    creature.stage = newStage;
  }
  const session = s.sessions[today] ?? emptySession(today);
  return { creature, sessions: { ...s.sessions, [today]: { ...session, gpEarned: session.gpEarned + gp } } };
}

/** Friday growth: 3 full study days in a row that week lifts the creature to its next stage (once per week). */
function withGrowth(s: AppState, today: DateKey): Partial<AppState> {
  const friday = growthDue(s, today);
  if (!friday) return {};
  const next = s.creature.stage === 'egg' ? undefined : nextStage(s.creature.stage);
  const growthFridays = [...(s.growthFridays ?? []), friday];
  if (!next) return { growthFridays };
  return { ...withGp(s, Math.max(0, next.gp - s.creature.gp)), growthFridays };
}

/** Recompute today's earned play time (idempotent: one "earned" ledger entry per day). */
function recomputeDay(s: AppState, date: DateKey): Partial<AppState> {
  const session = s.sessions[date];
  if (!session) return {};
  const { total } = computeDayPlay(dayPlayInput(s, date));
  const ledger = s.ledger.filter((e) => !(e.date === date && e.reason === 'earned'));
  if (total > 0) ledger.push({ date, minutes: total, reason: 'earned' });
  return { ledger, sessions: { ...s.sessions, [date]: { ...session, playEarned: total } } };
}

/** Keeps subject test dates and the overall test date in step with the exam list. */
function withExams(s: AppState): Partial<AppState> {
  const { subjects, globalTestDate } = applyExams(s.subjects, s.exams ?? [], todayKey());
  return { subjects, exams: s.exams ?? [], plan: { ...s.plan, globalTestDate } };
}

export const useStore = create<Store>()(
    (set) => {
      const update = (fn: (s: AppState) => Partial<AppState>) => set((s) => fn(s) as Partial<Store>);
      const updateToday = (fn: (s: AppState, today: DateKey) => Partial<AppState>) =>
        set((s) => {
          const today = todayKey();
          const patch = fn(s, today);
          const merged = { ...s, ...patch } as AppState;
          const day = { ...merged, ...recomputeDay(merged, today) } as AppState;
          return { ...patch, ...recomputeDay(merged, today), ...withGrowth(day, today) } as Partial<Store>;
        });

      return {
        ...initialState(),
        hydrated: false,

        setupProfile: (name, world, parentLabel) => update(() => ({ profile: { name, world, parentLabel, createdAt: new Date().toISOString() } })),
        setParentLabel: (parentLabel) => update((s) => ({ profile: s.profile && { ...s.profile, parentLabel } })),
        setWorld: (world) => update((s) => ({ profile: s.profile && { ...s.profile, world } })),

        setPortion: (chapterId, status) => update((s) => ({
          subjects: s.subjects.map((sub) => ({ ...sub, chapters: sub.chapters.map((c) => (c.id === chapterId ? { ...c, portionStatus: status } : c)) })),
        })),
        setTestDate: (subjectId, date) => update((s) => (subjectId === 'global'
          ? { plan: { ...s.plan, globalTestDate: date } }
          : { subjects: s.subjects.map((x) => (x.id === subjectId ? { ...x, testDate: date } : x)) })),
        regeneratePlan: () => update((s) => ({ plan: autoSpread(s.subjects, s.plan, todayKey()) })),
        movePlannedBlock: (blockId, from, to) => update((s) => moveBlockPure(s.plan, s.subjects, blockId, from, to)),
        removePlannedBlock: (date, blockId) => update((s) => {
          const days = { ...s.plan.days, [date]: (s.plan.days[date] ?? []).filter((b) => b.id !== blockId) };
          if (!days[date].length) delete days[date];
          return { plan: { ...s.plan, days } };
        }),
        addPlannedBlock: (date, block) => update((s) => ({
          plan: { ...s.plan, days: { ...s.plan.days, [date]: [...(s.plan.days[date] ?? []), { ...block, id: uid('pb'), manual: true }] } },
        })),

        startSession: (selected, lightDay, swaps) => update((s) => {
          const today = todayKey();
          const prev = s.sessions[today] ?? emptySession(today);
          const swapStreak = { ...s.swapStreak };
          for (const sw of swaps) {
            swapStreak[sw.from] = (swapStreak[sw.from] ?? 0) + 1;
            swapStreak[sw.to] = 0;
          }
          for (const b of selected) swapStreak[b.subjectId] = 0;
          const lightTokens = lightDay ? { ...s.lightTokens, [weekStart(today)]: today } : s.lightTokens;
          return {
            swapStreak, lightTokens,
            sessions: { ...s.sessions, [today]: { ...prev, selected, lightDay: prev.lightDay || lightDay, swaps: [...prev.swaps, ...swaps] } },
          };
        }),

        beginBlock: (planned, extra) => update(() => ({
          activeBlock: {
            planned, extra, pausedMs: 0, startedAt: Date.now(),
            phase: planned.type === 'practice' || planned.type === 'boss' || planned.subjectId === 'maths' ? 'briefing' : 'focus',
          },
        })),
        finishBriefing: (completed) => updateToday((s, today) => {
          const session = s.sessions[today] ?? emptySession(today);
          return {
            activeBlock: s.activeBlock && { ...s.activeBlock, phase: 'focus', startedAt: Date.now(), pausedMs: 0 },
            sessions: { ...s.sessions, [today]: { ...session, briefingsDone: session.briefingsDone + (completed ? 1 : 0) } },
          };
        }),
        pauseBlock: () => update((s) => ({ activeBlock: s.activeBlock && !s.activeBlock.pausedAt ? { ...s.activeBlock, pausedAt: Date.now() } : s.activeBlock })),
        resumeBlock: () => update((s) => {
          const a = s.activeBlock;
          if (!a?.pausedAt) return {};
          return { activeBlock: { ...a, pausedMs: a.pausedMs + (Date.now() - a.pausedAt), pausedAt: undefined } };
        }),
        finishFocus: () => update((s) => ({ activeBlock: s.activeBlock && { ...s.activeBlock, phase: 'log', pausedAt: undefined } })),
        abandonBlock: () => update(() => ({ activeBlock: undefined })),

        submitBlock: (input) => updateToday((s, today) => {
          const a = s.activeBlock;
          if (!a) return {};
          const blockId = uid('blk');
          const takeaways = { ...s.takeaways };
          const ids: string[] = [];
          for (const t of input.takeaways) {
            const id = uid('tk');
            const tk: Takeaway = {
              id, blockId, subjectId: a.planned.subjectId, chapterId: a.planned.chapterId, date: today, text: t.text.trim(),
              ownQuestion: t.ownQuestion?.trim() || undefined, ownAnswer: t.ownAnswer?.trim() || undefined,
              intervalStep: 0, nextDue: initialDue(today), history: [],
            };
            takeaways[id] = tk;
            ids.push(id);
          }
          const elapsed = Math.round((Date.now() - a.startedAt - a.pausedMs) / 60000);
          const block: BlockLog = {
            id: blockId, date: today, subjectId: a.planned.subjectId, chapterId: a.planned.chapterId, type: a.planned.type,
            startedAt: new Date(a.startedAt).toISOString(), minutes: Math.max(1, Math.min(elapsed, a.planned.minutes)),
            takeawayIds: ids, exerciseTypes: input.exerciseTypes, exerciseNote: input.exerciseNote, completedGate: true, extra: a.extra,
          };
          const subjects = a.planned.chapterId && (a.planned.type === 'learn' || a.planned.type === 'practice')
            ? s.subjects.map((sub) => ({ ...sub, chapters: sub.chapters.map((c) => (c.id === a.planned.chapterId && !c.doneDates.includes(today) ? { ...c, doneDates: [...c.doneDates, today] } : c)) }))
            : s.subjects;
          const session = s.sessions[today] ?? emptySession(today);
          const base: AppState = {
            ...s, takeaways, subjects,
            blocks: { ...s.blocks, [blockId]: block },
            sessions: { ...s.sessions, [today]: { ...session, blockIds: [...session.blockIds, blockId] } },
            activeBlock: { ...a, phase: 'break', breakStartedAt: Date.now() },
          };
          const extraGp = a.extra ? config.gp.extraBlock : 0;
          return { ...base, ...withGp(base, config.gp.block + extraGp, a.planned.subjectId) };
        }),
        endBreak: () => update(() => ({ activeBlock: undefined })),

        logMistake: (subjectId, category, note) => updateToday((s, today) => {
          const mistakes = [...s.mistakes, { id: uid('m'), date: today, subjectId, category, note: note.trim() }];
          const validToday = mistakes.filter((m) => m.date === today && isValidMistakeNote(m.note)).length;
          const base = { ...s, mistakes };
          if (isValidMistakeNote(note) && validToday <= config.gp.maxMistakeGpPerDay) {
            const withRare = validToday === 1 && !s.creature.cosmetics.includes('detective-monocle')
              ? { ...base, creature: { ...base.creature, cosmetics: [...base.creature.cosmetics, 'detective-monocle'] } } : base;
            const rareStar = mistakes.filter((m) => isValidMistakeNote(m.note)).length >= 10 && !withRare.creature.cosmetics.includes('star-cloak')
              ? { ...withRare, creature: { ...withRare.creature, cosmetics: [...withRare.creature.cosmetics, 'star-cloak'] } } : withRare;
            return { ...rareStar, ...withGp(rareStar, config.gp.mistake) };
          }
          return base;
        }),

        prepareRecall: () => update((s) => {
          const today = todayKey();
          const session = s.sessions[today] ?? emptySession(today);
          if (session.recall) return {};
          const picks = selectRecall(Object.values(s.takeaways), s.subjects, today);
          if (!picks.length) return {};
          const chapterTitle = (id?: string) => s.subjects.flatMap((x) => x.chapters).find((c) => c.id === id)?.title;
          return { sessions: { ...s.sessions, [today]: { ...session, recall: picks.map((t) => toRecallItem(t, chapterTitle(t.chapterId))) } } };
        }),
        rateRecall: (index, rating) => update((s) => {
          const today = todayKey();
          const session = s.sessions[today];
          if (!session?.recall) return {};
          const recall = session.recall.map((r, i) => (i === index ? { ...r, rating } : r));
          return { sessions: { ...s.sessions, [today]: { ...session, recall } } };
        }),
        completeRecall: () => updateToday((s, today) => {
          const session = s.sessions[today];
          if (!session?.recall || session.recallDone) return {};
          const takeaways = { ...s.takeaways };
          for (const r of session.recall) {
            const t = takeaways[r.takeawayId];
            if (t && r.rating) takeaways[r.takeawayId] = schedule(t, r.rating, today);
          }
          const base = { ...s, takeaways, sessions: { ...s.sessions, [today]: { ...session, recallDone: true, recallScore: recallScore(session.recall) } } };
          return { ...base, ...withGp(base, config.gp.recall) };
        }),

        spendPlay: (minutes, reason) => update((s) => (minutes > 0 ? { ledger: [...s.ledger, { date: todayKey(), minutes: -minutes, reason }] } : {})),
        markReportSent: (date, note) => update((s) => {
          const session = s.sessions[date];
          return session ? { sessions: { ...s.sessions, [date]: { ...session, reportSent: true, reportNote: note } } } : {};
        }),
        setReportNote: (date, note) => update((s) => {
          const session = s.sessions[date];
          return session ? { sessions: { ...s.sessions, [date]: { ...session, reportNote: note } } } : {};
        }),

        setMuted: (muted) => update((s) => ({ settings: { ...s.settings, muted } })),
        setPinHash: (parentPinHash) => update((s) => ({ settings: { ...s.settings, parentPinHash } })),
        setPaused: (paused) => update((s) => {
          const today = todayKey();
          const pausedDays = paused && !s.settings.pausedDays.includes(today) ? [...s.settings.pausedDays, today] : s.settings.pausedDays;
          return { settings: { ...s.settings, paused, pausedDays } };
        }),
        setExamWeekLightDay: (examWeekLightDay) => update((s) => ({ settings: { ...s.settings, examWeekLightDay } })),
        setChaptersReviewed: (chaptersReviewed) => update((s) => ({ settings: { ...s.settings, chaptersReviewed } })),
        updateChapter: (subjectId, chapterId, patch) => update((s) => ({
          subjects: s.subjects.map((x) => (x.id !== subjectId ? x : { ...x, chapters: x.chapters.map((c) => (c.id === chapterId ? { ...c, ...patch } : c)) })),
        })),
        addChapter: (subjectId, title) => update((s) => ({
          subjects: s.subjects.map((x) => (x.id !== subjectId ? x : {
            ...x, chapters: [...x.chapters, { id: uid(`${x.id}-c`), subjectId, number: x.chapters.length + 1, title, weight: 1, portionStatus: 'out', doneDates: [] }],
          })),
        })),
        deleteChapter: (subjectId, chapterId) => update((s) => ({
          subjects: s.subjects.map((x) => (x.id !== subjectId ? x : { ...x, chapters: x.chapters.filter((c) => c.id !== chapterId).map((c, i) => ({ ...c, number: i + 1 })) })),
        })),
        renameSubject: (subjectId, name) => update((s) => ({ subjects: s.subjects.map((x) => (x.id === subjectId ? { ...x, name } : x)) })),
        addSubject: (name) => {
          const id = uid('subj');
          update((s) => {
            const subjects = [...s.subjects, { id, name, kind: guessKind(name), color: nextColor(s.subjects.map((x) => x.color)), chapters: [] }];
            return withExams({ ...s, subjects });
          });
          return id;
        },
        deleteSubject: (subjectId) => update((s) => {
          // logged study history stays; the subject leaves the plan, portions and exams
          const days = Object.fromEntries(Object.entries(s.plan.days).map(([d, bl]) => [d, bl.filter((b) => b.subjectId !== subjectId)]).filter(([, bl]) => (bl as unknown[]).length));
          const exams = (s.exams ?? []).map((e) => (e.subjectIds === 'all' ? e : { ...e, subjectIds: e.subjectIds.filter((x) => x !== subjectId) }));
          return withExams({ ...s, subjects: s.subjects.filter((x) => x.id !== subjectId), plan: { ...s.plan, days }, exams });
        }),
        setSubjectKind: (subjectId, kind) => update((s) => ({ subjects: s.subjects.map((x) => (x.id === subjectId ? { ...x, kind } : x)) })),
        /** Pasted or uploaded portions: new chapters are marked "In portion". */
        addChapters: (subjectId, titles, mode) => update((s) => ({
          subjects: s.subjects.map((x) => {
            if (x.id !== subjectId) return x;
            const kept = mode === 'replace' ? x.chapters.filter((c) => c.doneDates.length > 0).map((c) => ({ ...c, portionStatus: 'out' as const })) : x.chapters;
            const existing = new Set(kept.map((c) => c.title.toLowerCase()));
            const added = titles.filter((t) => !existing.has(t.toLowerCase())).map((title) => ({
              id: uid(`${x.id}-c`), subjectId, number: 0, title, weight: 1, portionStatus: 'in' as const, doneDates: [],
            }));
            const chapters = [...(mode === 'replace' ? [...added, ...kept] : [...kept, ...added])].map((c, i) => ({ ...c, number: i + 1 }));
            return { ...x, chapters };
          }),
        })),
        clearAllSubjects: () => update((s) => withExams({ ...s, subjects: [], plan: { ...s.plan, days: Object.fromEntries(Object.entries(s.plan.days).filter(([d]) => d < todayKey())) }, exams: [] })),
        saveExam: (exam) => update((s) => {
          const list = s.exams ?? [];
          const exams = exam.id && list.some((e) => e.id === exam.id)
            ? list.map((e) => (e.id === exam.id ? { ...e, ...exam, id: e.id } : e))
            : [...list, { ...exam, id: uid('exam') }];
          return withExams({ ...s, exams });
        }),
        deleteExam: (id) => update((s) => withExams({ ...s, exams: (s.exams ?? []).filter((e) => e.id !== id) })),

        /** Replace the chapter lists with a ready-made portions list and draft a fresh plan from today. */
        loadTemplate: (templateId) => update((s) => {
          const t = [...TEMPLATES, ...SCHOOL_TEMPLATES].find((x) => x.id === templateId);
          if (!t) return {};
          const today = todayKey();
          const subjects = subjectsFromTemplate(t);
          const pastDays = Object.fromEntries(Object.entries(s.plan.days).filter(([d]) => d < today));
          return { subjects, plan: autoSpread(subjects, { ...s.plan, days: pastDays }, today), settings: { ...s.settings, chaptersReviewed: true } };
        }),
        nameCreature: (name) => update((s) => ({ creature: { ...s.creature, name } })),
        ackCelebration: () => update((s) => ({ creature: { ...s.creature, pendingCelebration: undefined } })),
        setCustomArt: (stage, imageId) => update((s) => {
          const customArt = { ...s.creature.customArt };
          if (imageId) customArt[stage] = imageId; else delete customArt[stage];
          return { creature: { ...s.creature, customArt } };
        }),
        addGalleryItem: (id) => update((s) => ({ gallery: [{ id, createdAt: new Date().toISOString(), pinned: false }, ...s.gallery] })),
        addSong: (song) => update((s) => ({ songs: [song, ...(s.songs ?? [])].slice(0, 30) })),
        renameSong: (id, title) => update((s) => ({ songs: (s.songs ?? []).map((x) => (x.id === id ? { ...x, title } : x)) })),
        removeSong: (id) => update((s) => ({ songs: (s.songs ?? []).filter((x) => x.id !== id) })),
        recordChessWin: () => update((s) => ({ chessWins: (s.chessWins ?? 0) + 1 })),
        recordQuizStreak: (streak) => update((s) => ({ quizBest: Math.max(s.quizBest ?? 0, streak) })),
        recordRunnerScore: (score) => update((s) => ({ runnerBest: Math.max(s.runnerBest ?? 0, score) })),
        recordSingingScore: (score) => update((s) => ({ singingBest: Math.max(s.singingBest ?? 0, score) })),
        togglePin: (id) => update((s) => ({ gallery: s.gallery.map((g) => (g.id === id ? { ...g, pinned: !g.pinned } : g)) })),
        removeGalleryItem: (id) => update((s) => ({ gallery: s.gallery.filter((g) => g.id !== id) })),
        addCustomChapter: (bank, paper) => update((s) => ({
          customBanks: [...(s.customBanks ?? []).filter((b) => b.id !== bank.id), bank],
          customPapers: paper ? [...(s.customPapers ?? []).filter((p) => p.id !== paper.id), paper] : s.customPapers,
        })),
        /** The owner family's school content becomes this child's own uploaded chapters and paper formats (once). */
        importSchoolPack: () => update((s) => {
          if (s.schoolPack === SCHOOL_PACK_VERSION) return {};
          const haveB = new Set((s.customBanks ?? []).map((b) => b.id));
          const haveP = new Set((s.customPapers ?? []).map((p) => p.id));
          return {
            customBanks: [...(s.customBanks ?? []), ...SCHOOL_BANKS.filter((b) => !haveB.has(b.id))],
            customPapers: [...(s.customPapers ?? []), ...schoolPapers().filter((p) => !haveP.has(p.id))],
            schoolPack: SCHOOL_PACK_VERSION,
          };
        }),
        /**
         * An uploaded portions list or contents page: listed chapters are "in portion" (added if new),
         * other chapters of those subjects are out; new subjects are created; a fresh plan is drafted.
         */
        applyPortions: (list) => update((s) => {
          const norm = (x: string) => x.toLowerCase().replace(/&/g, 'and').replace(/[^a-z0-9]+/g, ' ').trim();
          const subjects = s.subjects.map((x) => ({ ...x, chapters: [...x.chapters] }));
          for (const item of list) {
            if (!item.name.trim() || !item.chapters.length) continue;
            let sub = subjects.find((x) => norm(x.name) === norm(item.name));
            if (!sub) {
              sub = { id: uid('subj'), name: item.name.trim(), kind: guessKind(item.name), color: nextColor(subjects.map((x) => x.color)), chapters: [] };
              subjects.push(sub);
            }
            const target = sub;
            const listed = new Set<string>();
            item.chapters.forEach((c, i) => {
              const found = target.chapters.find((x) => norm(x.title) === norm(c.title));
              if (found) { found.portionStatus = 'in'; listed.add(found.id); return; }
              const ch = { id: uid('ch'), subjectId: target.id, number: c.number ?? target.chapters.length + i + 1, title: c.title.trim(), weight: 1, portionStatus: 'in' as const, doneDates: [] };
              target.chapters.push(ch);
              listed.add(ch.id);
            });
            target.chapters = target.chapters.map((x) => (listed.has(x.id) ? x : { ...x, portionStatus: 'out' as const }));
          }
          const today = todayKey();
          const pastDays = Object.fromEntries(Object.entries(s.plan.days).filter(([d]) => d < today));
          return withExams({ ...s, subjects, plan: autoSpread(subjects, { ...s.plan, days: pastDays }, today), settings: { ...s.settings, chaptersReviewed: true } });
        }),
        addPaperFormat: (paper) => update((s) => ({ customPapers: [...(s.customPapers ?? []).filter((p) => p.id !== paper.id), paper] })),
        removeCustomBank: (id) => update((s) => ({ customBanks: (s.customBanks ?? []).filter((b) => b.id !== id) })),
        markPrinted: (id) => update((s) => ({ papers: (s.papers ?? []).map((p) => (p.id === id ? { ...p, prints: (p.prints ?? 0) + 1 } : p)) })),
        savePaper: (p) => {
          const id = uid('paper');
          update((s) => ({ papers: [{ ...p, id, createdAt: new Date().toISOString() }, ...(s.papers ?? [])].slice(0, 100) }));
          return id;
        },
        setPaperScore: (id, score) => update((s) => ({ papers: (s.papers ?? []).map((x) => (x.id === id ? { ...x, score } : x)) })),
        removePaper: (id) => update((s) => ({ papers: (s.papers ?? []).filter((x) => x.id !== id) })),
        setSchoolName: (schoolName) => update((s) => ({ settings: { ...s.settings, schoolName } })),
        markFeedback: (weekStart) => update((s) => ({ feedbackWeeks: [...(s.feedbackWeeks ?? []), weekStart] })),

        /** Runs on load: keeps pause days frozen and grants the "kept your light token" weekly bonus. */
        dailyHousekeeping: () => update((s) => {
          const today = todayKey();
          let out: Partial<AppState> = {};
          // older profiles set test dates by hand: turn them into exams once, then let exams drive the dates
          if (!(s.exams ?? []).length && (s.plan.globalTestDate || s.subjects.some((x) => x.testDate))) {
            const exams: Exam[] = [];
            if (s.plan.globalTestDate) exams.push({ id: uid('exam'), name: 'Exam', date: s.plan.globalTestDate, subjectIds: 'all' });
            for (const x of s.subjects) if (x.testDate && x.testDate !== s.plan.globalTestDate) exams.push({ id: uid('exam'), name: `${x.name} test`, date: x.testDate, subjectIds: [x.id] });
            out = { ...out, exams };
          }
          out = { ...out, ...withExams({ ...s, ...out } as AppState) };
          // maths practice blocks are now longer: bring planned (not yet started) days up to date
          const mm = config.blocks.mathsPracticeMinutes;
          const plan = (out.plan ?? s.plan);
          if (Object.entries(plan.days).some(([d, bs]) => d >= today && bs.some((b) => b.type === 'practice' && b.minutes < mm))) {
            const days = Object.fromEntries(Object.entries(plan.days).map(([d, bs]) => [d, d >= today ? bs.map((b) => (b.type === 'practice' && b.minutes < mm ? { ...b, minutes: mm } : b)) : bs]));
            out = { ...out, plan: { ...plan, days } };
          }
          if (s.settings.paused && !s.settings.pausedDays.includes(today)) {
            out.settings = { ...s.settings, pausedDays: [...s.settings.pausedDays, today] };
          }
          if (s.profile) {
            const lastWeek = addDays(weekStart(today), -7);
            const started = s.profile.createdAt.slice(0, 10) <= lastWeek;
            const studied = Object.values(s.blocks).some((b) => b.date >= lastWeek && b.date < weekStart(today));
            if (started && studied && !s.lightTokens[lastWeek] && !s.weekBonusesGiven.includes(lastWeek)) {
              const base = { ...s, ...out, weekBonusesGiven: [...s.weekBonusesGiven, lastWeek] } as AppState;
              out = { ...out, weekBonusesGiven: base.weekBonusesGiven, ...withGp(base, config.gp.unusedLightTokenWeek) };
            }
          }
          out = { ...out, ...withGrowth({ ...s, ...out } as AppState, today) };
          return out;
        }),

        chooseRoom: (roomId) => update((s) => {
          const today = todayKey();
          return s.roomChoice?.[today] ? {} : { roomChoice: { ...s.roomChoice, [today]: roomId } };
        }),

        replaceAll: (state) => set(() => ({ ...initialState(), ...state })),
        resetAll: () => set(() => ({ ...initialState() })),
      };
    },
);

export function snapshot(): AppState {
  const s = useStore.getState();
  return Object.fromEntries(Object.entries(s).filter(([k, v]) => typeof v !== 'function' && k !== 'hydrated')) as unknown as AppState;
}
