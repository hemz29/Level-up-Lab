import type { AppState } from '../types';
import { initialState, snapshot, useStore } from '../store';
import { computeStats } from '../engine/stats';
import { todayKey } from '../engine/dates';
import { deleteImage, getImage, kvStorage, putImage } from './db';
import * as cloud from './cloud';
import { cloudEnabled } from './supabase';
import { mergeStates, sameState } from './merge';

/**
 * Keeps the active child's progress saved: first to this device (IndexedDB, works offline),
 * then to the cloud a couple of seconds later. Copies are merged, never overwritten, so an old tab or
 * another device can't wipe out finished blocks.
 */
let activeChild: string | null = null;
let unsubscribe: (() => void) | null = null;
let timer: ReturnType<typeof setTimeout> | null = null;
let dirtyCloud = false;
let saving: Promise<void> = Promise.resolve();

export type SyncStatus = 'saved' | 'saving' | 'offline';
const listeners = new Set<(s: SyncStatus) => void>();
let status: SyncStatus = 'saved';
function setStatus(s: SyncStatus) { status = s; listeners.forEach((l) => l(s)); }
export function onSyncStatus(l: (s: SyncStatus) => void) { listeners.add(l); l(status); return () => { listeners.delete(l); }; }

const localKey = (id: string) => `state:${id}`;

interface Saved { state: AppState; updatedAt: string }

/** Merge two saved copies; the newer one's settings win, and both copies' work is kept. */
function combine(a: Saved | null, b: Saved | null): Saved | null {
  if (!a || !b) return a ?? b;
  const [newer, older] = a.updatedAt >= b.updatedAt ? [a, b] : [b, a];
  return { state: mergeStates(newer.state, older.state), updatedAt: newer.updatedAt };
}

async function readLocal(id: string): Promise<Saved | null> {
  const raw = await kvStorage.getItem(localKey(id));
  const main = raw ? (JSON.parse(raw) as Saved) : null;
  return combine(main, readBackup(id));
}

/** Bring another copy's work into what's on screen (only if it adds something). */
function absorb(other: Saved | null) {
  if (!other || !useStore.getState().hydrated) return;
  const mine = snapshot();
  const merged = mergeStates(mine, other.state);
  if (!sameState(mine, merged)) useStore.getState().replaceAll(merged);
}

// tabs on the same device tell each other when they save
const channel = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('level-up-lab-sync') : null;
channel?.addEventListener('message', (e: MessageEvent<{ child: string }>) => {
  if (e.data?.child && e.data.child === activeChild) void readLocal(e.data.child).then(absorb);
});

async function pullCloud() {
  if (!cloudEnabled || !activeChild) return;
  try { absorb(await cloud.fetchState(activeChild)); } catch { /* offline: try again later */ }
}

/** A synchronous copy written as the page closes or reloads (IndexedDB writes can be cut off then). */
const backupKey = (id: string) => `backup:${id}`;
function readBackup(id: string): Saved | null {
  try { const raw = localStorage.getItem(backupKey(id)); return raw ? (JSON.parse(raw) as Saved) : null; } catch { return null; }
}
function writeBackup() {
  if (!activeChild || !useStore.getState().hydrated) return;
  try { localStorage.setItem(backupKey(activeChild), JSON.stringify({ state: snapshot(), updatedAt: new Date().toISOString() })); } catch { /* full or private mode */ }
}

/**
 * Progress saved on this device before sign-in was switched on (single-device mode keeps it under
 * the id "local"). It is never deleted; the first time a child is opened after signing in, it can be
 * added to that child's account.
 */
export async function progressFromBefore(): Promise<{ name?: string; blocks: number; saved: Saved } | null> {
  try {
    if (localStorage.getItem('lul-local-imported')) return null;
  } catch { /* ignore */ }
  const saved = await readLocal('local').catch(() => null);
  if (!saved?.state?.profile) return null;
  return { name: saved.state.profile.name, blocks: Object.values(saved.state.blocks ?? {}).filter((b) => b.completedGate).length, saved };
}
export function markProgressFromBeforeHandled() { try { localStorage.setItem('lul-local-imported', new Date().toISOString()); } catch { /* ignore */ } }

export async function openChild(childId: string, adopt?: Saved): Promise<void> {
  await closeChild();
  activeChild = childId;
  const local = await readLocal(childId);
  let best = local;
  if (cloudEnabled) {
    try {
      const remote = await cloud.fetchState(childId);
      best = combine(local, remote);
      if (local && (!remote || !sameState(best!.state, remote.state))) dirtyCloud = true; // this device has work the cloud lacks
      for (const img of await cloud.fetchImages(childId)) {
        if (!(await getImage(img.image_id))) await putImage(img.image_id, img.data_url);
      }
    } catch {
      setStatus('offline');
      dirtyCloud = true;
    }
  }
  if (adopt) {
    // add this device's progress from before sign-in: everything in both copies is kept
    best = best ? { state: mergeStates(best.state, adopt.state), updatedAt: new Date().toISOString() } : { state: adopt.state, updatedAt: new Date().toISOString() };
    dirtyCloud = true;
    // drawings and chapter diagrams live beside the progress: send this device's copies up too
    if (cloudEnabled) {
      const ids = [
        ...(adopt.state.gallery ?? []).map((g) => g.id),
        ...Object.values(adopt.state.creature?.customArt ?? {}).filter((x): x is string => !!x),
        ...(adopt.state.customBanks ?? []).flatMap((b) => b.questions.map((q) => (q.type === 'picture' && q.image?.startsWith('img:') ? q.image.slice(4) : ''))).filter(Boolean),
      ];
      for (const id of new Set(ids)) {
        const url = await getImage(id).catch(() => undefined);
        if (url) await cloud.saveImage(childId, id, url).catch(() => undefined);
      }
    }
  }
  useStore.getState().replaceAll(best?.state ?? initialState());
  useStore.setState({ hydrated: true });
  useStore.getState().dailyHousekeeping();
  unsubscribe = useStore.subscribe((s, prev) => {
    // a brand-new profile (name, world) is saved straight away, not after the usual short wait
    if (s.profile && !prev.profile) void flush(); else schedule();
  });
  if (dirtyCloud) schedule();
}

function schedule() {
  if (timer) clearTimeout(timer);
  setStatus('saving');
  timer = setTimeout(() => { void flush(); }, 1500);
}

export function flush(): Promise<void> {
  if (timer) { clearTimeout(timer); timer = null; }
  const id = activeChild;
  if (!id) return saving;
  const state = snapshot();
  const updatedAt = new Date().toISOString();
  saving = saving.then(async () => {
    // merge with what another tab may have saved on this device in the meantime
    let toSave = state;
    const onDisk = await kvStorage.getItem(localKey(id)).then((r) => (r ? (JSON.parse(r) as Saved) : null)).catch(() => null);
    if (onDisk) toSave = mergeStates(state, onDisk.state);
    await kvStorage.setItem(localKey(id), JSON.stringify({ state: toSave, updatedAt }));
    try { localStorage.removeItem(backupKey(id)); } catch { /* ignore */ }
    channel?.postMessage({ child: id });
    if (!sameState(toSave, state) && activeChild === id) absorb({ state: toSave, updatedAt });
    if (!cloudEnabled) { setStatus('saved'); return; }
    try {
      // and with what another device may have saved to the cloud
      const remote = await cloud.fetchState(id);
      if (remote) {
        const merged = mergeStates(toSave, remote.state);
        if (!sameState(merged, toSave)) {
          toSave = merged;
          await kvStorage.setItem(localKey(id), JSON.stringify({ state: toSave, updatedAt }));
          if (activeChild === id) absorb({ state: toSave, updatedAt });
        }
      }
      await cloud.saveState(id, toSave, computeStats(toSave, todayKey()), updatedAt);
      dirtyCloud = false;
      setStatus('saved');
    } catch {
      dirtyCloud = true;
      setStatus('offline');
    }
  });
  return saving;
}

export async function closeChild() {
  if (!activeChild) return;
  await flush();
  unsubscribe?.();
  unsubscribe = null;
  activeChild = null;
  useStore.getState().resetAll();
  useStore.setState({ hydrated: false });
}

// retry cloud saves when the connection comes back, and save before the tab closes
if (typeof window !== 'undefined') {
  window.addEventListener('online', () => { if (dirtyCloud && activeChild) void flush(); });
  setInterval(() => { if (dirtyCloud && activeChild && navigator.onLine) void flush(); }, 60000);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden' && activeChild) { writeBackup(); void flush(); }
    if (document.visibilityState === 'visible' && activeChild) { void readLocal(activeChild).then(absorb); void pullCloud(); }
  });
  window.addEventListener('pagehide', () => { writeBackup(); void flush(); });
}

export function currentChildId() { return activeChild; }

/** Drawings: saved on this device and (for signed-in families) in the child's cloud copy. */
export async function storeImage(id: string, dataUrl: string) {
  await putImage(id, dataUrl);
  if (cloudEnabled && activeChild) await cloud.saveImage(activeChild, id, dataUrl).catch(() => undefined);
}

export async function dropImage(id: string) {
  await deleteImage(id);
  if (cloudEnabled && activeChild) await cloud.removeImage(activeChild, id).catch(() => undefined);
}

/** Parent → Erase everything: wipes this child's progress and drawings everywhere. */
export async function eraseActiveChild() {
  const ids = useStore.getState().gallery.map((g) => g.id);
  for (const id of ids) await deleteImage(id);
  if (cloudEnabled && activeChild) await cloud.removeAllImages(activeChild).catch(() => undefined);
  useStore.getState().resetAll();
  useStore.setState({ hydrated: true });
  await flush();
}

export async function forgetLocalChild(childId: string) {
  await kvStorage.removeItem(localKey(childId));
  try { localStorage.removeItem(backupKey(childId)); } catch { /* ignore */ }
}
