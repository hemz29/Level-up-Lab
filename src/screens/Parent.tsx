import { useEffect, useRef, useState } from 'react';
import QRCode from 'qrcode';
import { useStore, snapshot } from '../store';
import { config } from '../config';
import { toCsv } from '../engine/csv';
import { todayKey } from '../engine/dates';
import { getImage } from '../lib/db';
import { closeChild, eraseActiveChild, forgetLocalChild, storeImage } from '../lib/sync';
import { deleteAccount, deleteChild } from '../lib/cloud';
import { useAccount } from '../lib/account';
import { hashPin } from '../lib/pin';
import { chapterTitle, subjectById } from '../store/selectors';
import { PinGate } from '../components/PinGate';
import { TEMPLATES } from '../data/templates';
import type { AppState } from '../types';
import type { Screen } from '../App';

function download(name: string, content: string, type: string) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([content], { type }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

export function Parent({ go }: { go: (s: Screen) => void }) {
  return <div className="page"><PinGate onCancel={() => go('home')}><ParentInner go={go} /></PinGate></div>;
}

/** A QR code that opens "Add a chapter" on the parent's phone, where the camera is. */
function AddChapterCard({ go }: { go: (s: Screen) => void }) {
  const s = useStore();
  const [qr, setQr] = useState('');
  const url = `${window.location.origin}/?go=add-chapter`;
  useEffect(() => { void QRCode.toDataURL(url, { margin: 1, width: 360 }).then(setQr).catch(() => setQr('')); }, [url]);
  const mine = s.customBanks ?? [];
  return (
    <div className="card">
      <h2>📷 Add a chapter for worksheets</h2>
      <div className="qr-row">
        {qr && <img src={qr} alt="QR code that opens Add a chapter on your phone" className="qr" width={180} height={180} />}
        <div className="stack">
          <p>Scan this with your phone's camera to photograph a textbook chapter and the school's question paper. Claude writes the questions and copies the paper's format; you check them before they're saved.</p>
          <p className="muted small">On the phone, sign in with the same email and pick {s.profile?.name ?? 'your child'}. Already on your phone? Just tap the button.</p>
          <div className="row wrap"><button className="btn primary" onClick={() => go('add-chapter')}>Add a chapter on this device</button></div>
        </div>
      </div>
      {mine.length > 0 && (
        <>
          <h3>Chapters you've added</h3>
          <ul className="plain-list">
            {mine.map((b) => (
              <li key={b.id} className="row between">
                <span>{b.subject} · {b.chapter} <span className="muted small">({b.questions.length} questions)</span></span>
                <button className="btn ghost small" onClick={() => { if (confirm(`Remove ${b.chapter}? Papers already made from it can't be reopened.`)) s.removeCustomBank(b.id); }}>Remove</button>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}

function ParentInner({ go }: { go: (s: Screen) => void }) {
  const s = useStore();
  const [msg, setMsg] = useState('');
  const [newPin, setNewPin] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);
  const today = todayKey();
  const account = useAccount();

  const backup = async () => {
    const images: Record<string, string> = {};
    for (const id of [...s.gallery.map((g) => g.id), ...(s.songs ?? []).map((x) => x.id)]) { const url = await getImage(id); if (url) images[id] = url; }
    const data = { app: 'raagas-study-companion', exportedAt: new Date().toISOString(), state: snapshot(), images };
    download(`level-up-lab-backup-${today}.json`, JSON.stringify(data), 'application/json');
  };
  const restore = async (file: File) => {
    try {
      const data = JSON.parse(await file.text());
      if (data.app !== 'raagas-study-companion' || !data.state) throw new Error('Not a Level-Up Lab backup file');
      if (!confirm('Replace everything on this laptop with this backup?')) return;
      await eraseActiveChild();
      for (const [id, url] of Object.entries(data.images ?? {})) await storeImage(id, url as string);
      s.replaceAll(data.state as AppState);
      setMsg('Backup restored.');
    } catch (e) {
      setMsg(`Could not restore: ${e instanceof Error ? e.message : e}`);
    }
  };
  const csv = (kind: 'takeaways' | 'blocks' | 'mistakes') => {
    const rows =
      kind === 'takeaways' ? Object.values(s.takeaways).map((t) => ({ date: t.date, subject: subjectById(s, t.subjectId)?.name, chapter: chapterTitle(s, t.chapterId), text: t.text, ownQuestion: t.ownQuestion, ownAnswer: t.ownAnswer, nextDue: t.nextDue, ratings: t.history.map((h) => `${h.date}:${h.rating}`) }))
        : kind === 'blocks' ? Object.values(s.blocks).map((b) => ({ date: b.date, subject: subjectById(s, b.subjectId)?.name, chapter: chapterTitle(s, b.chapterId), type: b.type, minutes: b.minutes, exerciseTypes: b.exerciseTypes, note: b.exerciseNote, extra: b.extra }))
          : s.mistakes.map((m) => ({ date: m.date, subject: subjectById(s, m.subjectId)?.name, category: config.mistakeCategories.find((c) => c.id === m.category)?.label, note: m.note }));
    download(`${kind}-${today}.csv`, toCsv(rows as Record<string, unknown>[]), 'text/csv');
  };

  return (
    <div className="stack">
      <h1>Parent area</h1>
      {msg && <p className="hint">{msg}</p>}

      {account.mode === 'cloud' && (
        <div className="card">
          <h2>Account</h2>
          <p className="muted">Signed in as <strong>{account.email}</strong>. Daily reports go to this address. {s.profile?.name}'s progress is saved to your account, so it's there on any device you sign in on.</p>
          <div className="row wrap">
            <button className="btn" onClick={account.switchChild}>Switch child</button>
            <button className="btn" onClick={account.signOut}>Sign out</button>
            {account.isAdmin && <button className="btn" onClick={account.openAdmin}>Admin dashboard</button>}
          </div>
          <details>
            <summary>Remove or delete</summary>
            <div className="stack">
              <p className="muted small">Removing a child deletes their profile, progress and drawings permanently. Deleting your account removes you and all your children.</p>
              <div className="row wrap">
                <button className="btn ghost" onClick={async () => {
                  if (!confirm(`Permanently delete ${s.profile?.name ?? 'this child'}'s profile and all their progress?`)) return;
                  const id = account.childId;
                  try { await deleteChild(id); } catch (e) { setMsg((e as Error).message); return; }
                  await closeChild(); await forgetLocalChild(id); account.childRemoved();
                }}>Remove {s.profile?.name ?? 'this child'}</button>
                <button className="btn ghost" onClick={async () => {
                  if (!confirm('Permanently delete your account and ALL your children\'s data? This cannot be undone.') || !confirm('Are you completely sure?')) return;
                  const id = account.childId;
                  try { await deleteAccount(); } catch (e) { setMsg((e as Error).message); return; }
                  await closeChild(); await forgetLocalChild(id); account.signOut();
                }}>Delete my account</button>
              </div>
            </div>
          </details>
        </div>
      )}

      <AddChapterCard go={go} />

      <div className="card">
        <h2>Daily report</h2>
        <label className="field inline"><span>{s.profile?.name} sends reports to</span>
          <input defaultValue={s.profile?.parentLabel} maxLength={20} onBlur={(e) => e.target.value.trim() && s.setParentLabel(e.target.value.trim())} />
        </label>
        <p className="muted small">This is just the name the creature uses ("Tell {s.profile?.parentLabel} how today went").{account.mode === 'cloud' ? ' The email always goes to the signed-in account.' : ''}</p>
      </div>

      <div className="card">
        <h2>Pause</h2>
        <p className="muted">For illness, travel or school events. Freezes the consistency window; the creature sleeps peacefully. No penalty.</p>
        <label className="switch"><input type="checkbox" checked={s.settings.paused} onChange={(e) => s.setPaused(e.target.checked)} /> {s.settings.paused ? 'Paused' : 'Not paused'}</label>
      </div>

      <div className="card">
        <h2>Exam week</h2>
        <p className="muted">In the final 7 days before a test date, light-day tokens can be:</p>
        <div className="seg">
          {(['normal', 'half', 'off'] as const).map((v) => (
            <button key={v} className={s.settings.examWeekLightDay === v ? 'on' : ''} onClick={() => s.setExamWeekLightDay(v)}>
              {v === 'normal' ? 'Normal' : v === 'half' ? 'Half-block only' : 'Turned off'}
            </button>
          ))}
        </div>
      </div>

      <div className="card">
        <h2>Chapter lists</h2>
        <p className="muted">Load a ready-made list, or build your own in Plan → Subjects & exams.</p>
        <div className="template-box">
          <strong>Load a school portions list</strong>
          <p className="muted small">Replaces all subjects and chapters with the list below (every chapter marked "In portion") and drafts a new plan from today. Logged study history is kept.</p>
          {TEMPLATES.map((t) => (
            <div key={t.id} className="row wrap between">
              <span><strong>{t.name}</strong><br /><span className="muted small">{t.subjects.map((x) => x.name).join(' · ')}</span></span>
              <button className="btn small primary" onClick={() => { if (confirm(`Replace ${s.profile?.name ?? 'this child'}'s chapter lists with "${t.name}"?`)) { s.loadTemplate(t.id); setMsg(`Loaded "${t.name}" and drafted a new plan.`); } }}>Load</button>
            </div>
          ))}
        </div>
        <label className="switch"><input type="checkbox" checked={s.settings.chaptersReviewed} onChange={(e) => s.setChaptersReviewed(e.target.checked)} /> I've reviewed the chapter lists</label>
        <p className="muted small">Subjects, chapters, pasted portions and exam dates are edited in <strong>Plan → 1. Subjects & exams</strong>.</p>
      </div>

      <div className="card">
        <h2>Data</h2>
        {account.mode === 'cloud'
          ? <p className="muted">Progress is saved to your account and on this device. You can still download a backup or the logs.</p>
          : <p className="muted">Everything is stored only in this browser. <strong>Clearing browser data erases progress</strong>, so download a backup now and then.</p>}
        <div className="row wrap">
          <button className="btn primary" onClick={backup}>Download backup (JSON)</button>
          <button className="btn" onClick={() => fileRef.current?.click()}>Restore from backup</button>
          <input ref={fileRef} type="file" accept="application/json" hidden onChange={(e) => e.target.files?.[0] && restore(e.target.files[0])} />
        </div>
        <div className="row wrap">
          <button className="btn small" onClick={() => csv('takeaways')}>Takeaways CSV</button>
          <button className="btn small" onClick={() => csv('blocks')}>Study blocks CSV</button>
          <button className="btn small" onClick={() => csv('mistakes')}>Mistakes CSV</button>
        </div>
      </div>

      <div className="card">
        <h2>Parent PIN</h2>
        <form className="row" onSubmit={async (e) => { e.preventDefault(); if (!/^\d{4,6}$/.test(newPin)) return setMsg('PIN must be 4-6 digits.'); s.setPinHash(await hashPin(newPin)); setNewPin(''); setMsg('PIN updated.'); }}>
          <input type="password" inputMode="numeric" placeholder="New PIN" value={newPin} onChange={(e) => setNewPin(e.target.value)} />
          <button className="btn small">Change PIN</button>
        </form>
      </div>

      <div className="card">
        <h2>Game values</h2>
        <p className="muted small">GP, play time, recall intervals and mistake categories live in <code>src/config/config.json</code>. Tune them after the trial week.</p>
        <details><summary>Show current values</summary><pre className="report-preview">{JSON.stringify({ playTime: config.playTime, gp: config.gp, stages: config.stages, recall: config.recall }, null, 2)}</pre></details>
      </div>

      <div className="card danger">
        <h2>Start over</h2>
        <button className="btn ghost" onClick={async () => { if (confirm(`Erase ALL of ${s.profile?.name}'s progress? Download a backup first!`) && confirm('Really erase everything?')) await eraseActiveChild(); }}>Erase this child's progress</button>
      </div>
    </div>
  );
}
