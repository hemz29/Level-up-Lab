import { useEffect, useRef, useState } from 'react';
import { useStore } from '../store';
import { WORLDS } from '../lib/worlds';
import { usePlayMeter } from '../lib/usePlayMeter';
import { play } from '../lib/sound';
import { TimeUpOverlay } from '../components/TimeUpOverlay';
import type { Screen } from '../App';

const W = 960, H = 420, GROUND = 340, GRAV = 2600, JUMP = 900;
const SKY: Record<string, [string, string, string]> = {
  emberwick: ['#1b1440', '#6b3a6e', '#ffb347'],
  lumenwood: ['#16234d', '#3d5aa8', '#9fd8ff'],
  drift: ['#3a7bd5', '#8fd3ff', '#ff5fa2'],
};

type Thing = { x: number; w: number; h: number; kind: 'chimney' | 'coin'; y?: number; got?: boolean };

export function RunnerRoom({ go }: { go: (s: Screen) => void }) {
  const s = useStore();
  const { leftSec, timeUp } = usePlayMeter('runner');
  const canvas = useRef<HTMLCanvasElement>(null);
  const [phase, setPhase] = useState<'ready' | 'run' | 'over'>('ready');
  const [score, setScore] = useState(0);
  const best = s.runnerBest ?? 0;
  const world = s.profile!.world;
  const jumpRef = useRef<() => void>(() => {});

  const art = s.creature.stage === 'egg' ? WORLDS[world].art?.egg : (WORLDS[world].creatureArt?.[s.creature.stage]?.excited ?? WORLDS[world].creatureArt?.[s.creature.stage]?.happy);

  useEffect(() => {
    const c = canvas.current!.getContext('2d')!;
    const img = new Image();
    // the creature pictures are taller than wide and have empty space around the creature:
    // measure the visible creature so it is drawn at its real shape and its body is where it looks
    let sprite: { sx: number; sy: number; sw: number; sh: number } | null = null;
    img.onload = () => {
      const k = document.createElement('canvas');
      k.width = img.naturalWidth; k.height = img.naturalHeight;
      const kc = k.getContext('2d')!;
      kc.drawImage(img, 0, 0);
      try {
        const { data } = kc.getImageData(0, 0, k.width, k.height);
        let x0 = k.width, y0 = k.height, x1 = 0, y1 = 0;
        for (let yy = 0; yy < k.height; yy += 2) for (let xx = 0; xx < k.width; xx += 2) {
          if (data[(yy * k.width + xx) * 4 + 3] > 60) { if (xx < x0) x0 = xx; if (xx > x1) x1 = xx; if (yy < y0) y0 = yy; if (yy > y1) y1 = yy; }
        }
        sprite = x1 > x0 ? { sx: x0, sy: y0, sw: x1 - x0 + 2, sh: y1 - y0 + 2 } : { sx: 0, sy: 0, sw: k.width, sh: k.height };
      } catch { sprite = { sx: 0, sy: 0, sw: img.naturalWidth, sh: img.naturalHeight }; }
    };
    if (art) img.src = art;
    const PX = 150; // where the creature's middle runs
    /** The creature's drawn box: P tall, true width, feet on y. */
    const body = () => {
      const w = sprite ? Math.min(P * 1.4, (P * sprite.sw) / sprite.sh) : P;
      return { x: PX - w / 2, y: y - P, w, h: P };
    };
    const [top, mid, glow] = SKY[world] ?? SKY.drift;
    let raf = 0, lastT = 0, dist = 0, coins = 0, speed = 360, spawn = 0, scroll = 0;
    let y = GROUND, vy = 0, jumps = 0, alive = phase === 'run';
    const things: Thing[] = [];
    const stars = Array.from({ length: 40 }, () => ({ x: Math.random() * W, y: Math.random() * 200, r: Math.random() * 1.6 + 0.4 }));
    const P = 70; // player size

    jumpRef.current = () => {
      if (!alive) return;
      if (jumps < 2) { vy = -JUMP * (jumps ? 0.85 : 1); jumps++; play('nudge'); }
    };

    const draw = () => {
      const g = c.createLinearGradient(0, 0, 0, H);
      g.addColorStop(0, top); g.addColorStop(0.7, mid); g.addColorStop(1, glow);
      c.fillStyle = g; c.fillRect(0, 0, W, H);
      c.fillStyle = 'rgba(255,255,255,0.8)';
      for (const st of stars) { c.beginPath(); c.arc((st.x - scroll * 0.05 + W * 10) % W, st.y, st.r, 0, 7); c.fill(); }
      // far skyline
      c.fillStyle = 'rgba(20,16,50,0.45)';
      for (let i = 0; i < 14; i++) { const bx = ((i * 97 - scroll * 0.25) % (W + 100) + W + 100) % (W + 100) - 100; const bh = 80 + ((i * 53) % 90); c.fillRect(bx, GROUND - bh + 20, 70, bh); }
      // rooftop
      c.fillStyle = '#2b2346'; c.fillRect(0, GROUND, W, H - GROUND);
      c.fillStyle = '#463a6e';
      for (let i = 0; i < 20; i++) { const tx = ((i * 60 - scroll) % W + W) % W; c.fillRect(tx, GROUND + 4, 40, 6); }
      for (const t of things) {
        if (t.kind === 'chimney') {
          c.fillStyle = '#8c4a3a'; c.fillRect(t.x, GROUND - t.h, t.w, t.h);
          c.fillStyle = '#6b3528'; c.fillRect(t.x - 5, GROUND - t.h, t.w + 10, 12);
        } else if (!t.got) {
          c.fillStyle = '#ffd34d'; c.beginPath(); c.arc(t.x, t.y!, 13, 0, 7); c.fill();
          c.fillStyle = '#ffef9e'; c.beginPath(); c.arc(t.x - 3, t.y! - 3, 5, 0, 7); c.fill();
        }
      }
      // player
      const bd = body();
      if (sprite && img.complete && img.naturalWidth) c.drawImage(img, sprite.sx, sprite.sy, sprite.sw, sprite.sh, bd.x, bd.y, bd.w, bd.h);
      else { c.fillStyle = '#fff'; c.beginPath(); c.arc(PX, y - P / 2, P / 2, 0, 7); c.fill(); }
      if (!alive) return;
      c.fillStyle = '#fff'; c.font = '600 22px system-ui, sans-serif'; c.textAlign = 'right';
      c.fillText(`${Math.floor(dist / 10) + coins * 10}`, W - 20, 36);
      c.font = '600 15px system-ui, sans-serif'; c.fillText(`🪙 ${coins}`, W - 20, 58);
    };

    const step = (t: number) => {
      const dt = Math.min(0.033, lastT ? (t - lastT) / 1000 : 0);
      lastT = t;
      if (alive) {
        speed = Math.min(820, speed + dt * 9);
        dist += speed * dt; scroll += speed * dt;
        vy += GRAV * dt; y += vy * dt;
        if (y >= GROUND) { y = GROUND; vy = 0; jumps = 0; }
        spawn -= dt;
        if (spawn <= 0) {
          const h = 40 + Math.random() * 60;
          const cw = 34 + Math.random() * 24;
          things.push({ x: W + 20, w: cw, h, kind: 'chimney' });
          // a coin centred over the chimney, high enough to grab while jumping it
          if (Math.random() < 0.7) things.push({ x: W + 20 + cw / 2, w: 0, h: 0, kind: 'coin', y: GROUND - h - 50 - Math.random() * 50 });
          if (Math.random() < 0.4) things.push({ x: W + 220, w: 0, h: 0, kind: 'coin', y: GROUND - P / 2 });
          spawn = Math.max(0.75, 1.6 - speed / 900) + Math.random() * 0.7;
        }
        for (const th of things) th.x -= speed * dt;
        while (things.length && things[0].x < -80) things.shift();
        // the creature's body for bumping: its visible box, trimmed a little so near-misses feel fair
        const bd = body();
        const px = bd.x + bd.w * 0.15, pw = bd.w * 0.7, ptop = bd.y + bd.h * 0.1, pbot = bd.y + bd.h * 0.95;
        for (const th of things) {
          if (th.kind === 'chimney' && px + pw > th.x && px < th.x + th.w && pbot > GROUND - th.h && ptop < GROUND) {
            alive = false;
            const final = Math.floor(dist / 10) + coins * 10;
            setScore(final); setPhase('over'); s.recordRunnerScore(final); play('break');
          }
          // a coin is caught when it touches the creature's visible body
          if (th.kind === 'coin' && !th.got) {
            const nx = Math.max(bd.x, Math.min(th.x, bd.x + bd.w)), ny = Math.max(bd.y, Math.min(th.y!, bd.y + bd.h));
            if ((th.x - nx) ** 2 + (th.y! - ny) ** 2 < 13 * 13) { th.got = true; coins++; play('accept'); }
          }
        }
      }
      draw();
      raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [phase]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (e.code === 'Space' || e.code === 'ArrowUp') { e.preventDefault(); if (phase === 'run') jumpRef.current(); else if (!timeUp) setPhase('run'); }
    };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [phase, timeUp]);

  return (
    <div className="page runner-room">
      <div className="row between wrap">
        <h1>Sky runner</h1>
        <div className="row wrap">
          {best > 0 && <span className="pill">Best: {best}</span>}
          <span className="pill strong" aria-live="polite">{Math.max(0, Math.floor(leftSec / 60))} min left</span>
          <button className="btn ghost" onClick={() => go('rooms')}>Leave</button>
        </div>
      </div>
      <div className="runner-wrap">
        <canvas ref={canvas} width={W} height={H} className="runner-canvas" onPointerDown={(e) => { e.preventDefault(); if (phase === 'run') jumpRef.current(); }} />
        {phase !== 'run' && (
          <div className="runner-card">
            {phase === 'ready'
              ? <><h2>Ready?</h2><p>Jump over the chimneys and grab the coins. Tap the screen (or press Space) to jump. Tap again in the air for a double jump!</p></>
              : <><h2>{score > best - 1 && score >= best ? 'New best! 🎉' : 'Bonk!'}</h2><p>Score: <strong>{score}</strong>{best ? ` · Best: ${Math.max(best, score)}` : ''}</p></>}
            <button className="btn primary big" autoFocus onClick={() => setPhase('run')}>{phase === 'ready' ? 'Start running' : 'Run again'}</button>
          </div>
        )}
      </div>
      {timeUp && <TimeUpOverlay go={go} />}
    </div>
  );
}
