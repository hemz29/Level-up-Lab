import { useRef, useState } from 'react';
import { compressPhoto } from '../lib/chapterImport';

/**
 * The page the QR code opens on a phone: just a camera. No sign-in and no app setup;
 * a short-lived link from the computer's "Add a chapter" screen lets it send photos there.
 */
type Kind = 'chapter' | 'paper';
interface Shot { id: string; kind: Kind; preview: string; name: string; state: 'sending' | 'sent' | 'failed'; error?: string }

export default function SnapPage() {
  const token = new URLSearchParams(window.location.search).get('t') ?? '';
  const [kind, setKind] = useState<Kind>('chapter');
  const [shots, setShots] = useState<Shot[]>([]);
  const [fatal, setFatal] = useState(token ? '' : 'This link is missing its code. Scan the QR code on the computer again.');
  const camera = useRef<HTMLInputElement>(null);
  const gallery = useRef<HTMLInputElement>(null);
  const queue = useRef(Promise.resolve());

  const update = (id: string, patch: Partial<Shot>) => setShots((xs) => xs.map((x) => (x.id === id ? { ...x, ...patch } : x)));

  const send = (file: File, k: Kind) => {
    const id = Math.random().toString(36).slice(2);
    setShots((xs) => [...xs, { id, kind: k, preview: '', name: file.name, state: 'sending' }]);
    // one upload at a time keeps the pages in order and is gentle on a phone connection
    queue.current = queue.current.then(async () => {
      try {
        const p = await compressPhoto(file);
        update(id, { preview: p.preview });
        const res = await fetch('/api/snap', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ action: 'upload', token, kind: k, media_type: p.media_type, data: p.data }),
        });
        const json = await res.json().catch(() => ({}));
        if (res.status === 401) { setFatal(json.error ?? 'This link has expired. Scan the new QR code on the computer.'); update(id, { state: 'failed' }); return; }
        if (!res.ok) throw new Error(json.error ?? `Server said ${res.status}`);
        update(id, { state: 'sent' });
      } catch (e) {
        update(id, { state: 'failed', error: (e as Error).message });
      }
    });
  };
  const add = (list: FileList | null) => { for (const f of list ?? []) send(f, kind); };

  const sent = shots.filter((s) => s.state === 'sent');
  const sending = shots.some((s) => s.state === 'sending');

  return (
    <div className="snap">
      <header className="snap-head">
        <img src="/icon.svg" alt="" width={36} height={36} />
        <div><strong>Level-Up Lab</strong><span>Photos for a new chapter</span></div>
      </header>
      {fatal ? <p className="snap-fatal">{fatal}</p> : (
        <>
          <div className="snap-kind" role="radiogroup" aria-label="What are you photographing?">
            <button role="radio" aria-checked={kind === 'chapter'} className={kind === 'chapter' ? 'on' : ''} onClick={() => setKind('chapter')}>📖 Chapter pages</button>
            <button role="radio" aria-checked={kind === 'paper'} className={kind === 'paper' ? 'on' : ''} onClick={() => setKind('paper')}>📝 Question paper</button>
          </div>
          <button className="snap-shutter" onClick={() => camera.current?.click()}>
            <span aria-hidden="true">📷</span>
            Take a photo of {kind === 'chapter' ? 'a chapter page' : 'the question paper'}
          </button>
          <button className="snap-gallery" onClick={() => gallery.current?.click()}>or choose photos / a PDF</button>
          <input ref={camera} type="file" accept="image/*" capture="environment" hidden onChange={(e) => { add(e.target.files); e.target.value = ''; }} />
          <input ref={gallery} type="file" accept="image/*,application/pdf" multiple hidden onChange={(e) => { add(e.target.files); e.target.value = ''; }} />
          <p className="snap-tip">Lay the page flat in good light, with the page number in the photo. Each photo goes to the computer straight away.</p>

          {shots.length > 0 && (
            <>
              <p className="snap-count" aria-live="polite">
                {sending ? 'Sending…' : `✓ ${sent.length} sent to the computer`} · {shots.filter((s) => s.kind === 'chapter').length} chapter, {shots.filter((s) => s.kind === 'paper').length} paper
              </p>
              <div className="snap-grid">
                {shots.map((s, i) => (
                  <figure key={s.id} className={`snap-shot ${s.state}`}>
                    {s.preview ? <img src={s.preview} alt={`Photo ${i + 1}`} /> : <div className="snap-ph">{/\.pdf$/i.test(s.name) ? '📄' : '…'}</div>}
                    <figcaption>{s.kind === 'paper' ? '📝' : '📖'} {s.state === 'sent' ? '✓' : s.state === 'failed' ? '⚠️' : '…'}</figcaption>
                    {s.state === 'failed' && s.error && <span className="snap-err">{s.error}</span>}
                  </figure>
                ))}
              </div>
              {!sending && sent.length > 0 && <p className="snap-done">All done? Go back to the computer and press <strong>Make questions</strong>.</p>}
            </>
          )}
        </>
      )}
    </div>
  );
}
