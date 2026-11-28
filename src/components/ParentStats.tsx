import type { AppState, DateKey } from '../types';
import { addDays, diffDays, todayKey, weekStart } from '../engine/dates';
import { blocksDone, blocksRequired } from '../store/dayRules';
import { subjectById } from '../store/selectors';
import { ROOMS } from '../screens/Rooms';

/** All-time numbers for the Parent page, worked out from the full history (nothing is ever deleted). */
export function ParentStats({ s }: { s: AppState }) {
  const today = todayKey();
  const blocks = Object.values(s.blocks).filter((b) => b.completedGate);
  const studied = new Set(blocks.map((b) => b.date));
  const first = [...studied].sort()[0] ?? today;
  const minutes = blocks.reduce((a, b) => a + (b.minutes || 0), 0);

  // streaks: days with any study, and "full days" (the day's blocks all done)
  const streaks = (ok: (d: DateKey) => boolean) => {
    let best = 0, run = 0;
    for (let d = first; d <= today; d = addDays(d, 1)) { run = ok(d) ? run + 1 : 0; best = Math.max(best, run); }
    let cur = 0;
    for (let d = ok(today) ? today : addDays(today, -1); ok(d); d = addDays(d, -1)) cur++;
    return { cur, best };
  };
  const any = streaks((d) => studied.has(d));
  const full = streaks((d) => blocksDone(s, d) > 0 && blocksDone(s, d) >= blocksRequired(s, d));

  // subject heatmap: minutes per subject per week, all time
  const weeks: DateKey[] = [];
  for (let w = weekStart(first); w <= today; w = addDays(w, 7)) weeks.push(w);
  const subjectIds = [...new Set([...s.subjects.map((x) => x.id), ...blocks.map((b) => b.subjectId)])];
  const cell = new Map<string, { min: number; n: number }>();
  for (const b of blocks) {
    const k = `${b.subjectId}|${weekStart(b.date)}`;
    const c = cell.get(k) ?? { min: 0, n: 0 };
    cell.set(k, { min: c.min + (b.minutes || 0), n: c.n + 1 });
  }
  const maxCell = Math.max(1, ...[...cell.values()].map((c) => c.min));
  const rows = subjectIds.map((id) => {
    const mine = blocks.filter((b) => b.subjectId === id);
    const last = mine.map((b) => b.date).sort().at(-1);
    return { id, name: subjectById(s, id)?.name ?? id, min: mine.reduce((a, b) => a + (b.minutes || 0), 0), n: mine.length, last, idle: last ? diffDays(today, last) : null };
  }).sort((a, b) => b.min - a.min);
  const level = (m: number) => (m <= 0 ? 0 : Math.min(4, 1 + Math.floor((m / maxCell) * 3.999)));

  // play time: minutes spent per room, and how often each room was picked
  const spent = new Map<string, number>();
  for (const e of s.ledger) if (e.minutes < 0) spent.set(e.reason, (spent.get(e.reason) ?? 0) + -e.minutes);
  const picks = new Map<string, number>();
  for (const r of Object.values(s.roomChoice ?? {})) picks.set(r, (picks.get(r) ?? 0) + 1);
  const rooms = ROOMS.map((r) => ({ name: `${r.icon} ${r.name}`, min: spent.get(r.id) ?? 0, days: picks.get(r.id) ?? 0 })).sort((a, b) => b.min - a.min);
  const playTotal = rooms.reduce((a, r) => a + r.min, 0);
  const maxRoom = Math.max(1, ...rooms.map((r) => r.min));

  // worksheets
  const papers = s.papers ?? [];
  const printed = papers.reduce((a, p) => a + (p.prints ?? 0), 0);
  const marked = papers.filter((p) => typeof p.score === 'number');
  const avg = marked.length ? Math.round((marked.reduce((a, p) => a + (p.score! / p.marks), 0) / marked.length) * 100) : null;
  const fmtH = (m: number) => (m >= 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${m} min`);
  const wk = (d: DateKey) => new Date(d).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });

  return (
    <div className="stack">
      <div className="card">
        <h2>Study</h2>
        <p className="muted small">Since {wk(first)}: everything she has done, never deleted.</p>
        <div className="stat-tiles">
          <div className="stat-tile"><span className="stat-num">{any.cur}</span><span>day study streak now</span><small>best {any.best}</small></div>
          <div className="stat-tile"><span className="stat-num">{full.cur}</span><span>days in a row with all blocks done</span><small>best {full.best}</small></div>
          <div className="stat-tile"><span className="stat-num">{blocks.length}</span><span>blocks done</span><small>{fmtH(minutes)} of study</small></div>
          <div className="stat-tile"><span className="stat-num">{studied.size}</span><span>days studied</span><small>out of {diffDays(today, first) + 1}</small></div>
        </div>
      </div>

      <div className="card">
        <h2>Subjects: focus and left behind</h2>
        <p className="muted small">Each square is one week. Darker means more minutes on that subject. Hover a square for details.</p>
        <div className="heat-wrap">
          <table className="heat">
            <thead><tr><th />{weeks.map((w) => <th key={w} scope="col"><span>{wk(w)}</span></th>)}<th>Total</th><th>Last studied</th></tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id}>
                  <th scope="row">{r.name}</th>
                  {weeks.map((w) => {
                    const c = cell.get(`${r.id}|${w}`);
                    return <td key={w}><span className={`heat-cell l${level(c?.min ?? 0)}`} title={`${r.name}, week of ${wk(w)}: ${c ? `${c.min} min (${c.n} block${c.n === 1 ? '' : 's'})` : 'not studied'}`} /></td>;
                  })}
                  <td className="num">{fmtH(r.min)}</td>
                  <td className={r.idle === null || r.idle >= 7 ? 'behind' : ''}>{r.idle === null ? '⚠️ never' : r.idle === 0 ? 'today' : r.idle >= 7 ? `⚠️ ${r.idle} days ago` : `${r.idle} day${r.idle === 1 ? '' : 's'} ago`}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="heat-legend small muted" aria-hidden="true">Less <span className="heat-cell l0" /><span className="heat-cell l1" /><span className="heat-cell l2" /><span className="heat-cell l3" /><span className="heat-cell l4" /> More</div>
      </div>

      <div className="card">
        <h2>Play time</h2>
        <p className="muted small">{fmtH(playTotal)} played in total. Minutes per room, and on how many days she picked it.</p>
        <div className="bars">
          {rooms.map((r) => (
            <div key={r.name} className="bar-row">
              <span className="bar-label">{r.name}</span>
              <span className="bar-track"><span className="bar-fill" style={{ width: `${(r.min / maxRoom) * 100}%` }} title={`${r.name}: ${r.min} min over ${r.days} day${r.days === 1 ? '' : 's'}`} /></span>
              <span className="bar-num">{r.min} min · {r.days} day{r.days === 1 ? '' : 's'}</span>
            </div>
          ))}
        </div>
      </div>

      <div className="card">
        <h2>Worksheets</h2>
        <div className="stat-tiles">
          <div className="stat-tile"><span className="stat-num">{papers.length}</span><span>papers made</span></div>
          <div className="stat-tile"><span className="stat-num">{printed}</span><span>printed</span><small>counted from 28 Nov 2026</small></div>
          <div className="stat-tile"><span className="stat-num">{marked.length}</span><span>marked</span>{avg !== null && <small>average {avg}%</small>}</div>
        </div>
      </div>
    </div>
  );
}
