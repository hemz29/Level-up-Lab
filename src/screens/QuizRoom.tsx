import { useMemo, useRef, useState } from 'react';
import { useStore } from '../store';
import { usePlayMeter } from '../lib/usePlayMeter';
import { play } from '../lib/sound';
import { TimeUpOverlay } from '../components/TimeUpOverlay';
import { TOPICS, TRIVIA, type Topic, type Trivia } from '../data/trivia';
import type { Screen } from '../App';

const shuffle = <T,>(xs: T[]): T[] => { const a = [...xs]; for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
const CHEERS = ['Brilliant!', 'Spot on!', 'Yes!', 'You know your stuff!', 'Correct!', 'Nailed it!'];

/** Endless trivia: questions keep coming (shuffled, no repeats until all are used) until play time ends. */
export function QuizRoom({ go }: { go: (s: Screen) => void }) {
  const s = useStore();
  const { leftSec, timeUp } = usePlayMeter('quiz');
  const [topic, setTopic] = useState<Topic | 'all'>('all');
  const deck = useRef<Trivia[]>([]);
  const next = (t: Topic | 'all'): { item: Trivia; options: string[] } => {
    if (!deck.current.length) deck.current = shuffle(TRIVIA.filter((x) => t === 'all' || x.t === t));
    const item = deck.current.pop()!;
    return { item, options: shuffle(item.a) };
  };
  const [cur, setCur] = useState(() => next('all'));
  const [picked, setPicked] = useState<string | null>(null);
  const [score, setScore] = useState({ right: 0, total: 0, streak: 0 });
  const best = s.quizBest ?? 0;
  const topicName = useMemo(() => TOPICS.find((x) => x.id === cur.item.t), [cur]);

  const choose = (o: string) => {
    if (picked) return;
    setPicked(o);
    const right = o === cur.item.a[0];
    play(right ? 'accept' : 'nudge');
    setScore((sc) => {
      const streak = right ? sc.streak + 1 : 0;
      if (streak > best) s.recordQuizStreak(streak);
      return { right: sc.right + (right ? 1 : 0), total: sc.total + 1, streak };
    });
  };
  const advance = () => { setPicked(null); setCur(next(topic)); };
  const switchTopic = (t: Topic | 'all') => { setTopic(t); deck.current = []; setPicked(null); setCur(next(t)); };
  const correct = cur.item.a[0];

  return (
    <div className="page quiz-room">
      <div className="row between wrap">
        <h1>Quiz corner</h1>
        <div className="row wrap">
          {best > 0 && <span className="pill">Best streak: {best}</span>}
          <span className="pill strong" aria-live="polite">{Math.max(0, Math.floor(leftSec / 60))} min left</span>
          <button className="btn ghost" onClick={() => go('rooms')}>Leave</button>
        </div>
      </div>
      <div className="seg quiz-topics" aria-label="Topic">
        <button className={topic === 'all' ? 'on' : ''} onClick={() => switchTopic('all')}>🎲 Mix</button>
        {TOPICS.map((t) => <button key={t.id} className={topic === t.id ? 'on' : ''} onClick={() => switchTopic(t.id)}>{t.icon} {t.name}</button>)}
      </div>
      <div className="card quiz-card">
        <div className="row between">
          <span className="kicker">{topicName?.icon} {topicName?.name}</span>
          <span className="small muted">{score.right} / {score.total} right{score.streak > 1 ? ` · 🔥 ${score.streak} in a row` : ''}</span>
        </div>
        <h2 className="quiz-q">{cur.item.q}</h2>
        <div className="quiz-options">
          {cur.options.map((o) => {
            const state = !picked ? '' : o === correct ? 'right' : o === picked ? 'wrong' : 'dim';
            return <button key={o} className={`quiz-option ${state}`} onClick={() => choose(o)} disabled={!!picked}>{o}</button>;
          })}
        </div>
        {picked && (
          <div className="quiz-feedback" aria-live="polite">
            <p>{picked === correct ? `✅ ${CHEERS[score.total % CHEERS.length]}` : `❌ It's ${correct}.`}{cur.item.f ? ` ${cur.item.f}` : ''}</p>
            <button className="btn primary big" autoFocus onClick={advance}>Next question →</button>
          </div>
        )}
      </div>
      {timeUp && <TimeUpOverlay go={go} />}
    </div>
  );
}
