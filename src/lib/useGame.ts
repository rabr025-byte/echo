// src/lib/useGame.ts
// [Echo] 遊戲核心邏輯 — 依 docs/behavior-spec.md 實作
// 計分:答對 100 + min(combo×10, 500);答錯 HP-20、combo 歸零

import { useState, useRef, useCallback, useEffect } from 'react';
import type { Question, QuestionBank } from '../types/bank';
import { saveStat, addMistake, addRecord } from './storage';
import { loadGhost, saveGhostIfBetter, type GhostRun } from './ghost';
import { updateDaily } from './daily';
import { grade } from './grade';
import { sfx } from './sfx';

export type Mode = 'normal' | 'hard' | 'speed' | 'sudden_death' | 'mistake' | 'phantom' | 'essay';

// 這局答錯的題；申論沒有選項，selected 為 null。只在記憶體，不存檔。
export interface MissedQuestion { question: Question; selected: number | null; }

export interface FloatText { id: number; x: number; y: number; text: string; kind: 'good' | 'bad'; }

const shuffle = <T,>(arr: T[]): T[] => {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
};

const HP_MAX = 100;
const HP_LOSS = 20;          // 每次答錯扣血(可錯 5 次)
const BASE_POINTS = 100;
const COMBO_STEP = 10;
const COMBO_CAP = 500;

export function useGame(bank: QuestionBank, vibrateEnabled = true) {
  const [mode, setMode] = useState<Mode>('normal');
  const [questions, setQuestions] = useState<Question[]>([]);
  const [currentIdx, setCurrentIdx] = useState(0);
  const [selected, setSelected] = useState<number | null>(null);
  const [answered, setAnswered] = useState(false);
  const [score, setScore] = useState(0);
  const [hp, setHp] = useState(HP_MAX);
  const [combo, setCombo] = useState(0);
  const [bestCombo, setBestCombo] = useState(0);   // 本局最高連擊
  const [missed, setMissed] = useState<MissedQuestion[]>([]); // 本局答錯的題(血量上限,最多 5 題)
  const [comboBurst, setComboBurst] = useState(0); // 里程碑信號:達 5/10/15... 連擊時 +1,Quiz 監聽放特效
  const [stake, setStake] = useState(false);       // 賭注模式:本題分數×2,答錯扣 2 顆心
  const [ghost, setGhost] = useState<GhostRun | null>(null); // 上次最佳(幽靈)
  const [newRecord, setNewRecord] = useState(false);          // 本局破紀錄
  const [dailyAllDone, setDailyAllDone] = useState(false);    // 本局中達成每日全任務
  const runTimestamps = useRef<number[]>([]);                 // 本局每題答完的秒數
  const [points, setPoints] = useState(0);
  const [timer, setTimer] = useState(0);
  const [floats, setFloats] = useState<FloatText[]>([]);
  const [shake, setShake] = useState(false);
  const [finished, setFinished] = useState(false);

  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const elapsed = useRef(0);
  const startedRef = useRef(false);
  const answeredRef = useRef(false);
  const stepRef = useRef(0);
  const step = stepRef.current;

  const stopTimer = useCallback(() => {
    if (timerRef.current !== null) clearInterval(timerRef.current);
    timerRef.current = null;
  }, []);
  useEffect(() => stopTimer, [stopTimer]);

  const buildPool = useCallback((filters: { subject: number | null; category: number | null }) => {
    let pool = [...bank.questions];
    if (filters.subject !== null) pool = pool.filter(q => q.subject === filters.subject);
    if (filters.category !== null) pool = pool.filter(q => q.category === filters.category);
    return pool;
  }, [bank]);

  const start = useCallback((
    m: Mode,
    filters: { subject: number | null; category: number | null },
    externalQuestions?: Question[],
    normalCount?: number,   // 標準模式的題數(null/0 = 全部)
  ) => {
    let qs: Question[];
    if (m === 'mistake') {
      qs = shuffle(externalQuestions ?? []);
    } else if (m === 'phantom') {
      // AI 幻影:題目由外部(AI)提供
      qs = externalQuestions ?? [];
    } else if (m === 'essay') {
      const pool = bank.questions.filter(q => q.type === 'essay');
      if (pool.length === 0) return { ok: false, msg: '這個題庫沒有申論題' };
      qs = shuffle(pool).slice(0, 5);
    } else {
      const pool = buildPool(filters).filter(q => q.type !== 'essay'); // 一般模式排除申論
      if (pool.length === 0) return { ok: false, msg: '這個分類沒有題目' };
      if (m === 'speed') qs = pool; // 限時:全部照順序
      else if (m === 'sudden_death') qs = shuffle(pool);
      else if (m === 'hard') {
        qs = shuffle(pool).slice(0, 50);
      } else {
        // 標準模式:依使用者設定的題數,0 或未設定代表全部
        const want = normalCount && normalCount > 0 ? normalCount : pool.length;
        qs = shuffle(pool).slice(0, want);
      }
    }
    if (qs.length === 0) return { ok: false, msg: '沒有可用的題目' };

    setMode(m); setQuestions(qs);
    setCurrentIdx(0); setSelected(null); setAnswered(false);
    setScore(0); setHp(HP_MAX); setCombo(0); setBestCombo(0); setMissed([]); setComboBurst(0); setPoints(0); setStake(false);
    setGhost(m === 'mistake' || m === 'phantom' ? null : loadGhost(bank.bankId, m)); // 錯題/幻影不比幽靈
    setNewRecord(false); setDailyAllDone(false);
    runTimestamps.current = [];
    setTimer(0); setFloats([]); setFinished(false);
    stepRef.current++;
    answeredRef.current = false;
    startedRef.current = true;
    stopTimer();
    elapsed.current = 0;
    timerRef.current = setInterval(() => setTimer(++elapsed.current), 1000);
    return { ok: true };
  }, [bank.bankId, buildPool, stopTimer]);

  const pushFloat = (x: number, y: number, text: string, kind: 'good' | 'bad') => {
    const id = Date.now() + Math.random();
    setFloats(prev => [...prev, { id, x, y, text, kind }]);
    setTimeout(() => setFloats(prev => prev.filter(f => f.id !== id)), 1000);
  };

  const finish = useCallback((finalScore: number, total: number) => {
    stopTimer();
    startedRef.current = false;
    setFinished(true);
    if (updateDaily('finish')) setDailyAllDone(true);
    // 存幽靈(錯題/幻影模式不算)
    let beaten = false;
    if (mode !== 'mistake' && mode !== 'phantom') {
      const broke = saveGhostIfBetter(bank.bankId, mode, {
        timestamps: [...runTimestamps.current],
        score: finalScore, total,
        date: new Date().toISOString().slice(0, 10),
      });
      if (broke) setNewRecord(true);
      beaten = broke && ghost !== null;
    }
    // 和結算畫面同一套分級；沒過關就安靜結束
    const { celebrate } = grade(Math.round((finalScore / questions.length) * 100), hp > 0);
    if (celebrate > 0 || (beaten && hp > 0)) sfx.end(celebrate === 3 || beaten);
    addRecord(bank.bankId, {
      date: new Date().toLocaleDateString('zh-TW', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }),
      score: finalScore, total, mode, time: elapsed.current, points,
    });
  }, [bank.bankId, mode, points, ghost, questions.length, hp, stopTimer]);

  // 同一題只能接受一次作答；舊畫面的事件也不能改到新的一題。
  const lockAnswer = () => {
    if (!startedRef.current || stepRef.current !== step || answeredRef.current) return false;
    answeredRef.current = true;
    return true;
  };

  const feedback = (correct: boolean) => {
    if (vibrateEnabled && navigator.vibrate) navigator.vibrate(correct ? 30 : [50, 50, 50]);
    if (correct) sfx.right(combo + 1);
    else sfx.wrong();
  };

  const increaseCombo = () => {
    const nextCombo = combo + 1;
    setCombo(nextCombo);
    setBestCombo(best => Math.max(best, nextCombo));
    if (nextCombo % 5 === 0) setComboBurst(b => b + 1);
    if (nextCombo === 5 && updateDaily('combo5')) setDailyAllDone(true);
  };

  const answer = (idx: number, x: number, y: number) => {
    if (!lockAnswer()) return;
    const q = questions[currentIdx];
    const correct = idx === q.answer;
    setSelected(idx); setAnswered(true);
    // 組合題庫時,題目層級的統計要寫回它原本所屬的題庫
    const srcBank = q.sourceBankId ?? bank.bankId;
    const srcQid = q.sourceQuestionId ?? q.id;
    saveStat(srcBank, srcQid, correct);

    feedback(correct);

    setStake(false); // 賭注單題有效,答完歸零
    runTimestamps.current.push(timer); // 記錄本題答完時間(幽靈用)
    if (correct) {
      if (updateDaily('correct')) setDailyAllDone(true);
      const bonus = Math.min(combo * COMBO_STEP, COMBO_CAP);
      const pts = (BASE_POINTS + bonus) * (stake ? 2 : 1); // 賭注加倍
      setScore(s => s + 1);
      setPoints(p => p + pts);
      increaseCombo();
      pushFloat(x, y, `+${pts}`, 'good');
    } else {
      setCombo(0);
      setMissed(list => [...list, { question: q, selected: idx }]);
      pushFloat(x, y, `-${HP_LOSS}% HP`, 'bad');
      setShake(true); setTimeout(() => setShake(false), 500);
      addMistake(srcBank, srcQid);
      setHp(hp - HP_LOSS * (stake ? 2 : 1));
    }
  };

  // 申論題:評分結果回報(score 0-100;60 以上算通過)
  const essayResolve = (score100: number) => {
    if (!lockAnswer()) return;
    const q = questions[currentIdx];
    const passed = score100 >= 60;
    setSelected(null); setAnswered(true);
    const srcBank = q.sourceBankId ?? bank.bankId;
    const srcQid = q.sourceQuestionId ?? q.id;
    saveStat(srcBank, srcQid, passed);
    runTimestamps.current.push(timer);
    feedback(passed);
    setStake(false);
    if (passed) {
      if (updateDaily('correct')) setDailyAllDone(true);
      const bonus = Math.min(combo * COMBO_STEP, COMBO_CAP);
      const pts = Math.round((BASE_POINTS + bonus) * (score100 / 100) * (stake ? 2 : 1));
      setScore(s2 => s2 + 1);
      setPoints(p => p + pts);
      increaseCombo();
      pushFloat(window.innerWidth / 2, window.innerHeight / 3, `+${pts}`, 'good');
    } else {
      setCombo(0);
      setMissed(list => [...list, { question: q, selected: null }]);
      pushFloat(window.innerWidth / 2, window.innerHeight / 3, `-${HP_LOSS}% HP`, 'bad');
      setShake(true); setTimeout(() => setShake(false), 500);
      addMistake(srcBank, srcQid);
      setHp(hp - HP_LOSS * (stake ? 2 : 1));
    }
  };

  const suddenDeath = mode === 'sudden_death' && answered && selected !== questions[currentIdx]?.answer;

  const next = useCallback(() => {
    if (!startedRef.current || stepRef.current !== step || !answeredRef.current) return;
    if (suddenDeath) return finish(score, currentIdx + 1);
    if (hp <= 0 || currentIdx >= questions.length - 1) return finish(score, questions.length);

    stepRef.current++;
    answeredRef.current = false;
    setCurrentIdx(currentIdx + 1); setAnswered(false); setSelected(null);
  }, [step, suddenDeath, hp, currentIdx, questions.length, finish, score]);

  // 以已提交的分數結算，換題或離開時取消延遲動作。
  const speedAdvance = mode === 'speed' && selected === questions[currentIdx]?.answer;
  useEffect(() => {
    if (!answered || finished || (!suddenDeath && hp > 0 && !speedAdvance)) return;
    const timeout = setTimeout(next, suddenDeath || hp <= 0 ? 1000 : 400);
    return () => clearTimeout(timeout);
  }, [answered, finished, suddenDeath, hp, speedAdvance, next]);

  const quit = useCallback(() => {
    stopTimer();
    sfx.stop();
    startedRef.current = false;
    stepRef.current++;
    setFinished(false);
    setAnswered(false);
    setQuestions([]);
  }, [stopTimer]);

  return {
    mode, questions, currentIdx, selected, answered,
    score, hp, combo, bestCombo, missed, comboBurst, points, timer, floats, shake, finished,
    stake, setStake,
    ghost, newRecord, dailyAllDone,
    current: questions[currentIdx],
    start, answer, essayResolve, next, quit,
    HP_MAX,
  };
}
