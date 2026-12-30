// src/components/Quiz.tsx
// [Echo] 答題畫面 v2 — 多巴胺爆發版
import { readLocal, writeLocal } from '../lib/localStorage';
import { useGame } from '../lib/useGame';
import { useState, useEffect, useRef } from 'react';
import { Heart, Dice5, Ghost, Sparkles, Volume2, VolumeX, Zap } from 'lucide-react';

interface Props {
  game: ReturnType<typeof useGame>;
  onQuit: () => void;
  onAiExplain?: (q: { question: string; options: string[]; answerText: string }) => Promise<string>;
  onGradeEssay?: (q: { question: string; rubric: string; userAnswer: string }) => Promise<{ score: number; comment: string }>;
  devMode?: boolean;
  soundOn: boolean;
  onToggleSound: () => void;
}

interface Particle { id: number; dx: number; dy: number; }

const QUIZ_TIP_KEY = 'echo:quiz_tip_seen';

export const Quiz = ({ game, onQuit, onAiExplain, onGradeEssay, devMode, soundOn, onToggleSound }: Props) => {
  const { current, currentIdx, questions, selected, answered, hp, combo, comboBurst, points, floats, shake, HP_MAX, stake, ghost, timer } = game;
  const [aiText, setAiText] = useState('');
  const [essayInput, setEssayInput] = useState('');
  const [grading, setGrading] = useState(false);
  const gradingRef = useRef(false);
  const explainRef = useRef<symbol | null>(null);
  const [gradeResult, setGradeResult] = useState<{ score: number; comment: string } | null>(null);
  const [aiLoading, setAiLoading] = useState(false);
  const [aiError, setAiError] = useState('');
  const [showQuizTip] = useState(() => readLocal(() => !localStorage.getItem(QUIZ_TIP_KEY), true));

  const [flash, setFlash] = useState(false);
  const [particles, setParticles] = useState<Particle[]>([]);
  const [comboKey, setComboKey] = useState(0);
  const [hitPulse, setHitPulse] = useState(0);   // 答對全畫面脈衝
  const [showCombo, setShowCombo] = useState(false); // combo 大字顯示中
  const questionHeading = useRef<HTMLHeadingElement>(null);
  const feedbackHeading = useRef<HTMLHeadingElement>(null);
  const lastBurst = useRef(0);
  const comboTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (comboBurst > lastBurst.current) {
      lastBurst.current = comboBurst;
      setFlash(true);
      setTimeout(() => setFlash(false), 500);
      // 24 顆粒子,飛更遠
      const ps = Array.from({ length: 24 }, (_, i) => {
        const angle = (Math.PI * 2 * i) / 24;
        const dist = 110 + Math.random() * 80;
        return { id: Date.now() + i, dx: Math.cos(angle) * dist, dy: Math.sin(angle) * dist };
      });
      setParticles(ps);
      setTimeout(() => setParticles([]), 800);
    }
  }, [comboBurst]);

  // 每次答對:combo 大字爆出 + 全畫面脈衝(一擊一爆,0.9 秒後自動消失)
  useEffect(() => {
    if (combo > 0) {
      setComboKey(k => k + 1);
      setHitPulse(h => h + 1);
      setShowCombo(true);
      if (comboTimer.current) clearTimeout(comboTimer.current);
      comboTimer.current = setTimeout(() => setShowCombo(false), 900);
    }
  }, [combo]);

  // 換題清空申論輸入與評分/AI 詳解
  useEffect(() => {
    setEssayInput(''); setGradeResult(null); setAiText(''); setAiError('');
    explainRef.current = null; setAiLoading(false); // 上一題還沒回來的詳解不要顯示在這一題
  }, [currentIdx]);

  useEffect(() => {
    if (showQuizTip) writeLocal(() => localStorage.setItem(QUIZ_TIP_KEY, '1'));
  }, [showQuizTip]);

  useEffect(() => {
    questionHeading.current?.focus({ preventScroll: true });
    window.scrollTo(0, 0);
  }, [currentIdx]);

  useEffect(() => {
    if (answered) feedbackHeading.current?.focus();
  }, [answered]);

  const hasProgress = currentIdx > 0 || answered || essayInput.trim().length > 0;
  useEffect(() => {
    if (!hasProgress || game.finished) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = true;
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [hasProgress, game.finished]);

  if (!current) return null;

  const handleAi = async () => {
    if (!onAiExplain) return;
    const request = Symbol();
    explainRef.current = request;
    setAiLoading(true); setAiError(''); setAiText('');
    try {
      const text = await onAiExplain({
        question: current.question, options: current.options,
        answerText: current.options[current.answer],
      });
      if (explainRef.current === request) setAiText(text);
    } catch (e) {
      if (explainRef.current === request) setAiError(e instanceof Error ? e.message : 'AI 解讀失敗');
    } finally {
      if (explainRef.current === request) setAiLoading(false);
    }
  };

  const isEssay = current.type === 'essay';
  const showStakeTip = showQuizTip && currentIdx === 0 && !stake;

  const handleQuit = () => {
    if (hasProgress && !window.confirm('要離開嗎？這局不會記分')) return;
    onQuit();
  };

  const handleEssaySubmit = async () => {
    if (!onGradeEssay || gradingRef.current || essayInput.trim().length < 10) return;
    gradingRef.current = true;
    setGrading(true); setAiError('');
    try {
      const r = await onGradeEssay({
        question: current.question,
        rubric: current.rubric ?? '',
        userAnswer: essayInput.trim(),
      });
      setGradeResult(r);
      game.essayResolve(r.score);
    } catch (e) {
      setAiError(e instanceof Error ? e.message : '評分失敗,請再試一次');
    } finally {
      gradingRef.current = false;
      setGrading(false);
    }
  };

  return (
    <main className={`quiz-shell min-h-screen max-w-md mx-auto w-full px-4 pb-8 flex flex-col safe-top ${shake ? 'quiz-shake' : ''}`}>
      {/* 答對全畫面綠色脈衝 */}
      {hitPulse > 0 && (
        <div key={`pulse-${hitPulse}`} className="fixed inset-0 z-30 pointer-events-none animate-hit-pulse"
          style={{ background: 'radial-gradient(circle at 50% 45%, color-mix(in srgb, var(--good) 30%, transparent) 0%, transparent 65%)' }} />
      )}
      {flash && (
        <div className="fixed inset-0 z-40 pointer-events-none animate-flash"
          style={{ background: 'radial-gradient(circle, color-mix(in srgb, var(--combo) 40%, transparent) 0%, transparent 70%)' }} />
      )}

      <div className="fixed inset-0 z-40 pointer-events-none flex items-center justify-center">
        {particles.map(p => (
          <div key={p.id} className="absolute w-2 h-2 rounded-full animate-particle"
            style={{ background: 'var(--combo)', '--dx': `${p.dx}px`, '--dy': `${p.dy}px` } as React.CSSProperties} />
        ))}
      </div>

      <div className="fixed inset-0 pointer-events-none z-50">
        {floats.map(f => (
          <div key={f.id}
            className={`absolute font-black text-2xl animate-burst ${f.kind === 'good' ? 'text-good' : 'text-bad'}`}
            style={{ left: f.x, top: f.y, textShadow: f.kind === 'good' ? '0 0 12px color-mix(in srgb, var(--good) 60%, transparent)' : 'none' }}>
            {f.text}
          </div>
        ))}
      </div>

      {/* 連擊能量光框(combo 越高越亮) */}
      {combo >= 3 && (
        <div className="combo-vignette"
          style={{ '--combo-glow': `${Math.min(combo * 12, 120)}`, '--combo-alpha': `${Math.min(combo * 6, 55)}` } as React.CSSProperties} />
      )}

      {/* combo 大字(一擊一爆,答對彈出後自動淡出) */}
      {combo > 1 && showCombo && (
        <div key={comboKey} className="fixed top-[15%] left-1/2 z-40 pointer-events-none animate-combo-smash">
          {/* 擴散光環 */}
          <div className="absolute left-1/2 top-1/2 w-24 h-24 rounded-full border-2 animate-ring"
            style={{ borderColor: 'var(--combo)' }} />
          <div className="text-center relative">
            <span className="font-black tabular-nums leading-none block"
              style={{ color: 'var(--combo)', fontSize: `${Math.min(3 + combo * 0.25, 6)}rem`,
                textShadow: `0 0 ${Math.min(combo * 4, 45)}px color-mix(in srgb, var(--combo) 90%, transparent)` }}>
              {combo}
            </span>
            <span className="block text-xs font-black tracking-[0.5em] -mt-1"
              style={{ color: 'var(--combo)', textShadow: '0 0 10px color-mix(in srgb, var(--combo) 70%, transparent)' }}>
              COMBO
            </span>
          </div>
        </div>
      )}

      {/* 頂部 HUD：進度、連擊、血量、分數與幽靈維持在一個安靜資訊列。 */}
      <div className="quiz-hud mb-5" data-testid="quiz-hud">
        <div className="quiz-hud-row">
        <div className="quiz-progress-label"><span className="quiz-eyebrow">進度</span><strong>{currentIdx + 1}<span> / {questions.length}</span></strong></div>
        <div className="quiz-hud-stat"><span className="quiz-eyebrow">連擊</span><strong style={{ color: combo > 0 ? 'var(--combo)' : 'var(--fg-dim)' }}>{combo}</strong></div>
        <div className="quiz-hearts" role="img" aria-label={`剩餘 ${Math.ceil(hp / 20)} 顆心`}>
          <div className="flex gap-1">
          {Array.from({ length: HP_MAX / 20 }).map((_, i) => {
            const heartsLeft = Math.ceil(hp / 20);
            const alive = i < heartsLeft;
            const isLast = alive && heartsLeft === 1;
            const justBroke = i === heartsLeft && answered; // 剛碎的那顆播碎裂
            return (
              <span key={`${i}-${alive}`}
                className={justBroke ? 'animate-heart-break' : isLast ? 'animate-heart-panic' : ''}
                style={{
                  color: alive ? 'var(--bad)' : 'color-mix(in srgb, var(--fg-dim) 35%, transparent)',
                  filter: alive ? 'drop-shadow(0 0 4px color-mix(in srgb, var(--bad) 50%, transparent))' : 'none',
                }}>
                <Heart aria-hidden="true" size={17} fill={alive ? 'currentColor' : 'none'} strokeWidth={alive ? 0 : 1.5} />
              </span>
            );
          })}
        </div>
        </div>
        <div className="quiz-points"><span className="quiz-eyebrow">分數</span><strong>{points}</strong></div>
        <button onClick={handleQuit} className="quiz-exit" aria-label="離開本局">離開</button>
        </div>
        <div className="quiz-hud-subrow">
          <div className="quiz-progress-track"><span style={{ width: `${((currentIdx + (answered ? 1 : 0)) / questions.length) * 100}%` }} /></div>
          {ghost && (() => {
            const ghostIdx = ghost.timestamps.filter(t => t <= timer).length;
            const ahead = ghostIdx >= 0 && (currentIdx + (answered ? 1 : 0)) > ghostIdx;
            return <span className="quiz-ghost" style={{ color: ahead ? 'var(--good)' : 'var(--fg-dim)' }}><Ghost size={12} /> {ahead ? '領先幽靈' : `幽靈 ${Math.min(ghostIdx + 1, ghost.total)}/${ghost.total}`}</span>;
          })()}
          <button type="button" onClick={onToggleSound} className="quiz-sound" aria-label="音效" aria-pressed={soundOn}>
            {soundOn ? <Volume2 aria-hidden="true" size={16} /> : <VolumeX aria-hidden="true" size={16} />}
          </button>
        </div>
      </div>
      <div className="quiz-dev-row">
          {devMode && !answered && (
            <button
              onClick={() => game.answer(current.answer, window.innerWidth / 2, window.innerHeight / 3)}
              className="text-combo text-xs tracking-widest border border-theme-border rounded-lg px-2 py-1 active:scale-95">
              <span className="flex items-center gap-1"><Zap aria-hidden="true" size={12} />自動答對</span>
            </button>
          )}
      </div>

      <div className="quiz-question-card mb-5" data-testid="question-card">
        {current.source && <div className="quiz-source">{current.source}</div>}
        <h1 ref={questionHeading} tabIndex={-1} className="quiz-question">{current.question}</h1>
      </div>

      {/* 賭注模式:答題前可押,分數×2 但答錯扣 2 顆心 */}
      {!answered && (
        <div className="mb-5">
          {showStakeTip && (
            <p id="quiz-stake-tip" className="mb-2 text-sm text-fg-dim" data-testid="quiz-first-tip">
              分數加倍，答錯扣 2 顆心。
            </p>
          )}
          <button onClick={() => game.setStake(!stake)} aria-pressed={stake}
            aria-describedby={showStakeTip ? 'quiz-stake-tip' : undefined}
            className={`quiz-stake px-4 py-2 rounded-full border text-xs font-black tracking-widest transition-all active:scale-95 ${
              stake ? 'quiz-stake-active animate-heart-panic' : 'quiz-stake-idle'
            }`}
            style={stake ? {
              borderColor: 'var(--combo)', color: 'var(--combo)',
              background: 'color-mix(in srgb, var(--combo) 12%, transparent)',
              boxShadow: '0 0 14px color-mix(in srgb, var(--combo) 50%, transparent)',
            } : undefined}>
            <span className="flex items-center gap-1.5">
              <Dice5 aria-hidden="true" size={14} />
              押賭注{stake && ' · 分數×2 / 答錯扣 2 心'}
            </span>
          </button>
        </div>
      )}

      {/* 申論題:輸入作答 */}
      {isEssay && (
        <div className="flex flex-col gap-3">
          <label htmlFor="quiz-essay" className="text-sm font-bold">你的回答</label>
          <textarea id="quiz-essay" value={essayInput} onChange={e => setEssayInput(e.target.value)}
            disabled={answered || grading}
            placeholder="輸入你的回答(至少 10 個字)…"
            rows={6}
            className="w-full bg-card border border-theme-border quiz-essay rounded-xl p-4 text-base outline-none focus:border-accent/50 resize-none leading-relaxed" />
          {!answered && (
            <button onClick={handleEssaySubmit} disabled={grading || essayInput.trim().length < 10}
              className={`w-full py-4 rounded-xl bg-accent text-accent-fg font-bold tracking-widest active:scale-[0.98] transition-all ${grading ? '' : 'disabled:opacity-40'}`}>
              {grading ? 'AI 評分中…' : '送出作答'}
            </button>
          )}
          {aiError && <div role="alert" className="p-3 rounded-xl border quiz-ai-error text-sm">{aiError}</div>}
          {gradeResult && (
            <div className="p-4 rounded-xl bg-card border animate-pop"
              style={{ borderColor: gradeResult.score >= 60 ? 'var(--good)' : 'var(--bad)' }}>
              <div className="flex items-baseline gap-2 mb-2">
                <span className="text-3xl font-black tabular-nums"
                  style={{ color: gradeResult.score >= 60 ? 'var(--good)' : 'var(--bad)' }}>
                  {gradeResult.score}
                </span>
                <span className="text-fg-dim text-xs">/ 100 · AI 評分僅供參考</span>
              </div>
              <p className="text-sm text-fg/80 leading-relaxed">{gradeResult.comment}</p>
            </div>
          )}
        </div>
      )}

      {/* 選擇題:選項 */}
      {!isEssay && (
      <div className="quiz-options flex flex-col gap-3" data-testid="quiz-options">
        {current.options.map((opt, i) => {
          const isCorrect = i === current.answer;
          const isPicked = i === selected;
          let cls = 'quiz-option-default';
          if (answered) {
            if (isCorrect) cls = 'quiz-option-correct';
            else if (isPicked) cls = 'quiz-option-wrong';
            else cls = 'quiz-option-muted';
          }
          return (
            <button key={i} data-testid={`quiz-option-${i}`} disabled={answered}
              onClick={e => game.answer(i, e.clientX, e.clientY)}
              className={`quiz-option w-full rounded-2xl border text-left transition-all active:scale-[0.99] ${cls} ${answered && isCorrect ? 'quiz-option-pop' : ''}`}>
              <span className="quiz-option-index">{String.fromCharCode(65 + i)}</span><span className="text-sm leading-relaxed">{opt}</span>
            </button>
          );
        })}
      </div>
      )}

      {answered && (
        <div className="mt-6">
          {!isEssay && (
            <h2 ref={feedbackHeading} tabIndex={-1} className="mb-3 font-bold">
              {selected === current.answer ? '答對了' : `答錯了。正解是 ${current.options[current.answer]}`}
            </h2>
          )}
          {current.explanation && (
            <div className="quiz-explanation p-4 rounded-xl bg-card border border-theme-border mb-4">
              <div className="text-fg-dim text-[0.75rem] tracking-widest mb-1">詳解</div>
              <p className="text-sm text-fg/70 leading-relaxed">{current.explanation}</p>
            </div>
          )}

          {onAiExplain && (
            <div className="mb-4">
              {!aiText && !aiLoading && (
                <button onClick={handleAi}
                  className="w-full py-3 rounded-xl border border-theme-border text-fg-dim text-sm font-bold tracking-widest active:scale-[0.98] transition-all">
                  <span className="flex items-center justify-center gap-1.5"><Sparkles aria-hidden="true" size={14} /> AI 解讀這題</span>
                </button>
              )}
              {aiLoading && <div className="w-full py-3 text-center text-fg-dim text-sm animate-pulse">AI 思考中…</div>}
              {aiError && <div role="alert" className="p-3 rounded-xl border quiz-ai-error text-sm">{aiError}</div>}
              {aiText && (
                <div className="p-4 rounded-xl bg-card border quiz-ai-explain">
                  <div className="text-fg-dim text-[0.75rem] tracking-widest mb-1 flex items-center gap-1"><Sparkles size={11} /> AI 解讀</div>
                  <p className="text-sm text-fg/80 leading-relaxed whitespace-pre-wrap">{aiText}</p>
                </div>
              )}
            </div>
          )}

          <button onClick={game.next} data-testid="next-question"
            className="quiz-primary-action w-full py-4 rounded-2xl bg-accent text-accent-fg font-bold tracking-widest active:scale-[0.98] transition-all">
            {currentIdx < questions.length - 1 ? '下一題' : '看結果'}
          </button>
        </div>
      )}
    </main>
  );
};
