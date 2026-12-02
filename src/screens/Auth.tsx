import { useState } from 'react';
import { supabase, supabaseAddress } from '../lib/supabase';
import * as cloud from '../lib/cloud';
import type { ChildRow } from '../lib/cloud';

export function Brand() {
  return (
    <div className="center auth-brand">
      <img src="/icon.svg" alt="" width={72} height={72} />
      <h1>Level-Up Lab</h1>
      <p className="muted">The study-habit coach for school kids: plan, focus, remember, and grow a creature along the way.</p>
    </div>
  );
}

/** Plain words for the sign-in problems a family can actually fix. */
function friendlyAuthError(m: string): string {
  if (/json|failed to fetch|networkerror|load failed|unexpected end/i.test(m)) {
    return `Can't reach the sign-in service (address in use: ${supabaseAddress || 'none'}). If you set this app up: it should be https://<your project id>.supabase.co, and VITE_SUPABASE_ANON_KEY should be the anon / publishable key. Then redeploy.`;
  }
  if (/rate limit|too many/i.test(m)) return 'Too many sign-in emails just now. Please wait a few minutes and try again (check your inbox and spam for an earlier email too).';
  return m;
}

/** Who is signing in on this device: a parent (family account) or a child (their own email, added by a parent). */
export type Role = 'parent' | 'child';
export function savedRole(): Role { try { return localStorage.getItem('lul-role') === 'child' ? 'child' : 'parent'; } catch { return 'parent'; } }

/** Sign in with an email link (or 6-digit code). No passwords. Parents and children each use their own email. */
export function SignIn() {
  const [role, setRoleState] = useState<Role>(savedRole);
  const setRole = (r: Role) => { setRoleState(r); try { localStorage.setItem('lul-role', r); } catch { /* ignore */ } };
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [step, setStep] = useState<'email' | 'code'>('email');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  return (
    <div className="setup">
      <Brand />
      <div className="card narrow">
        {step === 'email' ? (
          <form className="stack" onSubmit={async (e) => {
            e.preventDefault();
            setBusy(true); setErr('');
            let error: { message: string } | null = null;
            try {
              ({ error } = await supabase!.auth.signInWithOtp({ email: email.trim(), options: { shouldCreateUser: true, emailRedirectTo: window.location.origin } }));
            } catch (x) { error = { message: (x as Error).message }; }
            setBusy(false);
            if (error) setErr(friendlyAuthError(error.message)); else setStep('code');
          }}>
            <div className="tabs role-tabs" role="tablist" aria-label="Who is signing in?">
              <button type="button" role="tab" aria-selected={role === 'parent'} className={role === 'parent' ? 'on' : ''} onClick={() => setRole('parent')}>👩 Parent</button>
              <button type="button" role="tab" aria-selected={role === 'child'} className={role === 'child' ? 'on' : ''} onClick={() => setRole('child')}>🎒 Student</button>
            </div>
            <h2>{role === 'parent' ? 'Parent sign-in' : 'Student sign-in'}</h2>
            <p className="muted">{role === 'parent'
              ? 'Grown-ups sign in to set up their children and see how they are doing. We\'ll email you a sign-in link. No password needed.'
              : 'Use the email your parent added for you in Level-Up Lab. We\'ll email you a sign-in link, and you go straight to your own lab.'}</p>
            <label className="field"><span>{role === 'parent' ? 'Parent\'s email' : 'Your email'}</span>
              <input type="email" required autoFocus autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@example.com" />
            </label>
            {err && <p className="error">{err}</p>}
            <button className="btn primary big" disabled={busy || !email.includes('@')}>{busy ? 'Sending…' : 'Email me a sign-in link'}</button>
            <p className="muted small">{role === 'parent' ? 'By continuing you confirm you are the child\'s parent or guardian. ' : ''}<a href="/privacy.html" target="_blank" rel="noreferrer">Privacy</a></p>
          </form>
        ) : (
          <form className="stack" onSubmit={async (e) => {
            e.preventDefault();
            setBusy(true); setErr('');
            const { error } = await supabase!.auth.verifyOtp({ email: email.trim(), token: code.trim(), type: 'email' });
            setBusy(false);
            if (error) setErr('That code did not work. Use the link in the newest email, or send a new one.');
          }}>
            <h2>Check your email</h2>
            <p>We sent an email to <strong>{email}</strong>. <strong>Open it on this device and tap the link</strong> ("Log In" or "Confirm your email") to sign in.</p>
            <p className="muted small">It can take a minute, and may land in spam. You can close this page: the link signs you in either way.</p>
            <label className="field"><span>Got a 6-digit code instead? Type it here</span>
              <input inputMode="numeric" autoComplete="one-time-code" autoFocus maxLength={10} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} className="code-input" />
            </label>
            {err && <p className="error">{err}</p>}
            <div className="row">
              <button className="btn primary big" disabled={busy || code.length < 6}>{busy ? 'Checking…' : 'Sign in'}</button>
              <button type="button" className="btn ghost" onClick={() => { setStep('email'); setCode(''); setErr(''); }}>Use a different email</button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}

export function Consent({ userId, onDone, onSignOut }: { userId: string; onDone: () => void; onSignOut: () => void }) {
  const [ok, setOk] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  return (
    <div className="setup">
      <Brand />
      <div className="card narrow stack">
        <h2>Before your child starts</h2>
        <p>Level-Up Lab is a study coach. It doesn't teach content or show ads, and your child's notes and answers are never sent to an AI. (Parents can choose to send textbook photos to Claude to make worksheets.) Here's what it keeps so your child's progress is there on any device:</p>
        <ul>
          <li><strong>Your email</strong>, to sign in and to receive the daily report your child chooses to send.</li>
          <li><strong>Your child's nickname</strong> (no surname, school or photo needed).</li>
          <li><strong>Their study progress</strong>: plan, notes and takeaways, mistakes caught, quiz results, drawings and creature.</li>
        </ul>
        <p>Only you can see your child's notes and drawings. The Level-Up Lab team sees <strong>usage numbers only</strong> (for example study days, minutes and quiz scores) plus any feedback your child sends, to check that the app is helping. You can delete everything at any time from the Parent area.</p>
        <p className="muted small">Full details: <a href="/privacy.html" target="_blank" rel="noreferrer">privacy notice</a>.</p>
        <label className="switch"><input type="checkbox" checked={ok} onChange={(e) => setOk(e.target.checked)} /> I am the parent or guardian and I agree.</label>
        {err && <p className="error">{err}</p>}
        <div className="row">
          <button className="btn primary big" disabled={!ok || busy} onClick={async () => {
            setBusy(true);
            try { await cloud.acceptConsent(userId); onDone(); } catch (e) { setErr((e as Error).message); setBusy(false); }
          }}>Continue</button>
          <button className="btn ghost" onClick={onSignOut}>Sign out</button>
        </div>
      </div>
    </div>
  );
}

export function ChildPicker({ userId, email, children, onPick, onChanged, onSignOut, onAdmin }: {
  userId: string; email: string; children: ChildRow[];
  onPick: (c: ChildRow) => void; onChanged: () => void; onSignOut: () => void; onAdmin?: () => void;
}) {
  const [adding, setAdding] = useState(children.length === 0);
  const [name, setName] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

  return (
    <div className="setup">
      <Brand />
      <div className="card narrow stack">
        <h2>{children.length ? "Who's studying today?" : 'Add your child'}</h2>
        <div className="child-grid">
          {children.map((c) => (
            <button key={c.id} className="child-card" onClick={() => onPick(c)}>
              <span className="avatar" aria-hidden="true">{c.nickname.slice(0, 1).toUpperCase()}</span>
              <span>{c.nickname}</span>
            </button>
          ))}
          {!adding && children.length < 6 && <button className="child-card add" onClick={() => setAdding(true)}><span className="avatar">+</span><span>Add a child</span></button>}
        </div>
        {adding && (
          <form className="row wrap" onSubmit={async (e) => {
            e.preventDefault();
            setBusy(true); setErr('');
            try { await cloud.createChild(userId, name.trim()); setName(''); setAdding(false); onChanged(); } catch (x) { setErr((x as Error).message); }
            setBusy(false);
          }}>
            <input autoFocus maxLength={30} placeholder="Child's first name or nickname" value={name} onChange={(e) => setName(e.target.value)} aria-label="Child's nickname" />
            <button className="btn primary" disabled={!name.trim() || busy}>Add</button>
            {children.length > 0 && <button type="button" className="btn ghost" onClick={() => setAdding(false)}>Cancel</button>}
          </form>
        )}
        {err && <p className="error">{err}</p>}
        <div className="row between wrap">
          <span className="muted small">Signed in as {email}</span>
          <div className="row">
            {onAdmin && <button className="btn small" onClick={onAdmin}>Admin dashboard</button>}
            <button className="btn ghost small" onClick={onSignOut}>Sign out</button>
          </div>
        </div>
      </div>
    </div>
  );
}

/** A student signed in with an email no parent has added yet. */
export function NotLinked({ email, onSignOut, onParent }: { email: string; onSignOut: () => void; onParent: () => void }) {
  return (
    <div className="setup">
      <Brand />
      <div className="card narrow stack">
        <h2>Almost there!</h2>
        <p><strong>{email}</strong> isn't linked to a student yet.</p>
        <p className="muted">Ask your parent to open Level-Up Lab on their device, go to <strong>Parent → Account</strong>, and add this email next to your name. Then sign in again here.</p>
        <div className="row wrap">
          <button className="btn primary" onClick={onSignOut}>Sign out</button>
          <button className="btn ghost" onClick={onParent}>I'm actually a parent</button>
        </div>
      </div>
    </div>
  );
}
