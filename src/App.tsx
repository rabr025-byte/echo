// src/App.tsx
// [Echo] v0.3 能玩版 — 選單 / 答題 / 結算 / 題庫切換
import { useEffect, useRef, useState } from 'react';
import type { QuestionBank, Question } from './types/bank';
import { useGame, type Mode } from './lib/useGame';
import { loadMistakes } from './lib/storage';
import { loadSettings, saveSettings } from './lib/settings';
import { listenForSound, sfx } from './lib/sfx';
import { applyTheme } from './lib/themes';
import { checkInToday, type StreakData } from './lib/streak';
import { StreakCalendar } from './components/StreakCalendar';
import { Tutorial, isTutorialDone, markTutorialDone } from './components/Tutorial';
import { BankGuide } from './components/BankGuide';
import { StatsPanel } from './components/StatsPanel';
import { loadBanks, getActiveBankId, setActiveBankId, saveBank, BANK_READ_FAILED, ACTIVE_BANK_SAVE_FAILED } from './lib/bankStore';
import { SAVE_FAILED, STORAGE_NOTICE, notifyStorage } from './lib/localStorage';
import { composeBanks } from './lib/composeBank';
import type { AISettings } from './lib/ai/types';
import { parseAiJson } from './lib/ai/parseReply';
import { getProvider } from './lib/ai';
import { explainPrompt, phantomPrompt, gradeEssayPrompt } from './lib/ai/prompts';
import { validateBank } from './lib/validateBank';
import { Menu } from './components/Menu';
import { Quiz } from './components/Quiz';
import { Result } from './components/Result';
import { BankPicker } from './components/BankPicker';
import { Settings } from './components/Settings';
import { AiGenerate } from './components/AiGenerate';
import { PwaUpdate, usePwaUpdate } from './components/PwaUpdate';

type View = 'loading' | 'menu' | 'quiz' | 'result';

export const App = () => {
  const [bank, setBank] = useState<QuestionBank | null>(null);
  const [defaultBank, setDefaultBank] = useState<QuestionBank | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [view, setView] = useState<View>('loading');
  const [showPicker, setShowPicker] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [settings, setSettings] = useState<AISettings>(loadSettings);
  const [streak, setStreak] = useState<StreakData | null>(null);
  const [showStreak, setShowStreak] = useState(false);
  const [showTutorial, setShowTutorial] = useState(false);
  const [importToast, setImportToast] = useState('');
  const [storageNotice, setStorageNotice] = useState<{ message: string } | null>(null);

  useEffect(() => {
    const show = (event: Event) => setStorageNotice({ message: (event as CustomEvent<string>).detail });
    window.addEventListener(STORAGE_NOTICE, show);
    return () => window.removeEventListener(STORAGE_NOTICE, show);
  }, []);

  useEffect(() => {
    if (!storageNotice) return;
    const timer = window.setTimeout(() => setStorageNotice(null), 5000);
    return () => window.clearTimeout(timer);
  }, [storageNotice]);

  // 匯入成功後在選單顯示短暫提示。
  useEffect(() => {
    if (!importToast) return;
    const timer = window.setTimeout(() => setImportToast(''), 6000);
    return () => window.clearTimeout(timer);
  }, [importToast]);

  // 已經玩完一局的人，回到選單不再跳出新手導覽（視為已上手）
  useEffect(() => {
    if (view === 'result') {
      if (!isTutorialDone()) markTutorialDone();
      setShowTutorial(false);
    }
  }, [view]);

  // 首次開啟且題庫載入完成 → 啟動導引
  useEffect(() => {
    if (view === 'menu' && bank?.questions.some(q => q.type !== 'essay') && !isTutorialDone()) setShowTutorial(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bank, view]);

  // 每天首次打開記錄登入
  useEffect(() => {
    const { data } = checkInToday();
    setStreak(data);
  }, []);

  // 套用主題(載入時 + 主題變更時)
  useEffect(() => { applyTheme(settings.theme); }, [settings.theme]);

  useEffect(() => { sfx.set(settings.soundOn); }, [settings.soundOn]);
  useEffect(listenForSound, []);

  // 載入預設題庫
  useEffect(() => {
    fetch('/banks/echo_sample.json')
      .then(r => { if (!r.ok) throw new Error(`載入失敗 (${r.status})`); return r.json(); })
      .then((data: QuestionBank) => {
        setDefaultBank(data);
        // 若上次用的是自己上傳的題庫,自動還原
        const activeId = getActiveBankId();
        const savedBank = loadBanks(() => notifyStorage(BANK_READ_FAILED)).find(b => b.bankId === activeId);
        setBank(savedBank ?? data);
        setView('menu');
      })
      .catch(() => setLoadError(true));
  }, []);

  const title = bank ? `Echo · ${bank.displayName}` : 'Echo';
  useEffect(() => { document.title = title; }, [title]);

  if (loadError) return (
    <main className="min-h-screen flex flex-col items-center justify-center gap-4 p-8 text-center">
      <p role="alert" className="text-bad">題庫載入失敗。請檢查網路再試。</p>
      <button onClick={() => window.location.reload()} className="min-h-[44px] rounded-xl bg-accent px-4 font-bold text-accent-fg">
        重試
      </button>
    </main>
  );
  if (!bank) return (
    <div className="min-h-screen flex items-center justify-center">
      <p className="text-fg-dim text-sm animate-pulse">載入中…</p>
    </div>
  );

  return (
    <>
      <GameShell
        bank={bank}
        view={view} setView={setView}
        showPicker={showPicker} setShowPicker={setShowPicker}
        showSettings={showSettings} setShowSettings={setShowSettings}
        settings={settings}
        onSaveSettings={(s) => {
          if (!saveSettings(s)) return false;
          setSettings(s);
          return true;
        }}
        onToggleSound={() => {
          // 存不進去也要立刻生效，不能按了靜音還在響
          const next = { ...settings, soundOn: !settings.soundOn };
          sfx.set(next.soundOn);
          if (next.soundOn) sfx.preview();
          setSettings(next);
          if (!saveSettings(next)) notifyStorage(SAVE_FAILED);
        }}
        showTutorial={showTutorial} onTutorialDone={() => setShowTutorial(false)}
        streak={streak}
        showStreak={showStreak} setShowStreak={setShowStreak}
        defaultBank={defaultBank}
        onPickBank={(bs) => {
          const composed = composeBanks(bs);
          setBank(composed);
          // 只有單一題庫才記為「下次自動載入」,組合是臨時的
          const saved = bs.length !== 1 || setActiveBankId(bs[0].bankId);
          setShowPicker(false); setView('menu');
          return saved;
        }}
        onBankChanged={(changed) => setBank(now => now?.bankId === changed.bankId ? changed : now)}
        onImportSuccess={(imported) => {
          setImportToast(`《${imported.displayName}》共 ${imported.questions.length} 題。請核對題數，並抽查答案`);
        }}
      />
      {storageNotice && (
        <div className="fixed top-4 left-1/2 -translate-x-1/2 w-max max-w-[calc(100%_-_2rem)] px-4 py-2 rounded-xl bg-bg border border-theme-border text-fg text-sm z-50 pointer-events-none"
          role="alert" data-testid="storage-notice">
          {storageNotice.message}
        </div>
      )}
      {view === 'menu' && importToast && (
        <div className="fixed bottom-8 left-1/2 -translate-x-1/2 w-max max-w-[calc(100%-2rem)] px-5 py-3 rounded-xl bg-accent text-accent-fg text-sm font-bold tracking-wider z-50"
          role="status" aria-live="polite">
          {importToast}
        </div>
      )}
    </>
  );
};

// 把遊戲邏輯獨立成一層,確保 useGame 綁定當前 bank
function GameShell({
  bank, view, setView, showPicker, setShowPicker,
  showSettings, setShowSettings, settings, onSaveSettings, onToggleSound,
  showTutorial, onTutorialDone, streak, showStreak, setShowStreak,
  defaultBank, onPickBank, onImportSuccess, onBankChanged,
}: {
  bank: QuestionBank;
  view: View; setView: (v: View) => void;
  showPicker: boolean; setShowPicker: (b: boolean) => void;
  showSettings: boolean; setShowSettings: (b: boolean) => void;
  settings: AISettings; onSaveSettings: (s: AISettings) => boolean;
  onToggleSound: () => void;
  showTutorial: boolean; onTutorialDone: () => void;
  streak: StreakData | null;
  showStreak: boolean; setShowStreak: (b: boolean) => void;
  defaultBank: QuestionBank | null;
  onPickBank: (bs: QuestionBank[]) => boolean;
  onImportSuccess: (bank: QuestionBank) => void;
  onBankChanged: (bank: QuestionBank) => void;
}) {
  const game = useGame(bank, settings.vibrateEnabled);
  const [toast, setToast] = useState('');
  const [showGen, setShowGen] = useState(false);
  const [showGuide, setShowGuide] = useState(false);
  const [showStats, setShowStats] = useState(false);
  const [phantomLoading, setPhantomLoading] = useState(false);
  const toastTimer = useRef<ReturnType<typeof setTimeout>>();
  const phantomRequest = useRef<symbol | null>(null);
  // 等 AI 幻影時開始了別的練習,就放掉那次請求,晚到的結果不會蓋掉這一局
  useEffect(() => {
    if (view === 'quiz') { phantomRequest.current = null; setPhantomLoading(false); }
  }, [view]);

  // AI 詳解 handler
  const handleAiExplain = async (q: { question: string; options: string[]; answerText: string }) => {
    const provider = getProvider(settings.provider);
    const prompt = explainPrompt(q.question, q.options, q.answerText);
    return provider.generate(prompt, settings.apiKey);
  };

  // 申論題 AI 評分 handler
  const handleGradeEssay = async (q: { question: string; rubric: string; userAnswer: string }) => {
    const provider = getProvider(settings.provider);
    const raw = await provider.generate(gradeEssayPrompt(q.question, q.rubric, q.userAnswer), settings.apiKey);
    const parsed = parseAiJson(raw) as { score?: unknown; comment?: unknown };
    const score = Math.max(0, Math.min(100, Math.round(Number(parsed.score))));
    if (Number.isNaN(score)) throw new Error('AI 評分格式錯誤,請再試一次');
    return { score, comment: String(parsed.comment ?? '') };
  };

  const getMistakeQuestions = (): Question[] => {
    // 組合題庫:每題各自去它來源題庫的錯題本比對
    const cache = new Map<string, Set<string>>();
    const idsOf = (bankId: string) => {
      if (!cache.has(bankId)) cache.set(bankId, new Set(loadMistakes(bankId).map(m => m.id)));
      return cache.get(bankId)!;
    };
    return bank.questions.filter(q =>
      idsOf(q.sourceBankId ?? bank.bankId).has(q.sourceQuestionId ?? q.id)
    );
  };

  const showToast = (msg: string) => {
    clearTimeout(toastTimer.current);
    setToast(msg);
    toastTimer.current = setTimeout(() => setToast(''), Math.max(2000, msg.length * 160)); // 字多就停久一點
  };

  const handleStart = (m: Mode) => {
    if (m === 'phantom') { handlePhantom(); return; }
    if (m === 'essay' && !settings.apiKey) { showToast('申論題需要 AI 評分,請先到設定填入 API Key'); return; }
    const filters = { subject: null, category: null }; // 篩選 UI 待第五階段補
    const res = game.start(m, filters, m === 'mistake' ? getMistakeQuestions() : undefined, settings.quizCount);
    if (!res.ok) { showToast(res.msg ?? '無法開始'); return; }
    setView('quiz');
  };

  // AI 幻影:即時生一題來考
  const handlePhantom = async () => {
    if (phantomRequest.current) return;
    if (!settings.apiKey) { showToast('請先到設定填入 API Key'); return; }
    const request = Symbol();
    phantomRequest.current = request;
    setPhantomLoading(true);
    try {
      const provider = getProvider(settings.provider);
      const raw = await provider.generate(phantomPrompt(bank.displayName, settings.genDifficulty), settings.apiKey);
      if (phantomRequest.current !== request) return;
      const q = parseAiJson(raw) as Question;
      const bankCheck = validateBank({ bankId: 'phantom', displayName: 'x', name: 'x', questions: [q] });
      if (!bankCheck.ok) { showToast('AI 生題失敗,請再試一次'); return; }
      const res = game.start('phantom', { subject: null, category: null }, [q]);
      if (!res.ok) { showToast(res.msg ?? '無法開始'); return; }
      setView('quiz');
    } catch (err) {
      if (phantomRequest.current !== request) return;
      showToast(err instanceof Error ? err.message : 'AI 生題失敗');
    } finally {
      if (phantomRequest.current === request) {
        phantomRequest.current = null;
        setPhantomLoading(false);
      }
    }
  };

  // 遊戲結束自動切到結算
  useEffect(() => {
    if (view === 'quiz' && game.finished) setView('result');
  }, [game.finished, view, setView]);

  useEffect(() => {
    if (view === 'menu') window.scrollTo(0, 0);
  }, [view]);

  const mistakeCount = view === 'quiz' ? 0 : getMistakeQuestions().length;
  const canReload = view === 'menu' && !showTutorial && !showPicker && !showSettings &&
    !showStreak && !showGuide && !showStats && !showGen && !phantomLoading;
  const update = usePwaUpdate(canReload);

  return (
    <>
      {view === 'menu' && (
        <Menu bank={bank} mistakeCount={mistakeCount}
          updateNotice={update && <PwaUpdate {...update} />}
          hasApiKey={!!settings.apiKey}
          phantomLoading={phantomLoading}
          streakDays={streak?.current ?? 0}
          onOpenStreak={() => setShowStreak(true)}
          essayCount={bank.questions.filter(q => q.type === 'essay').length}
          onOpenStats={() => setShowStats(true)}
          quizCount={settings.quizCount}
          onChangeQuizCount={(n) => {
            if (!onSaveSettings({ ...settings, quizCount: n })) notifyStorage(SAVE_FAILED);
          }}
          onStart={handleStart}
          onOpenBankPicker={() => setShowPicker(true)}
          onOpenSettings={() => setShowSettings(true)}
          onOpenAiGenerate={() => setShowGen(true)} />
      )}
      {view === 'quiz' && (
        <Quiz game={game}
          onQuit={() => { game.quit(); setView('menu'); }}
          onAiExplain={settings.apiKey ? handleAiExplain : undefined}
          onGradeEssay={settings.apiKey ? handleGradeEssay : undefined}
          soundOn={settings.soundOn} onToggleSound={onToggleSound}
          devMode={settings.devMode} />
      )}
      {view === 'result' && (
        <Result game={game}
          onReplay={() => { handleStart(game.mode); }}
          replayLoading={phantomLoading}
          mistakeCount={mistakeCount}
          onPracticeMistakes={() => { handleStart('mistake'); }}
          onMenu={() => { game.quit(); setView('menu'); }} />
      )}

      {showPicker && (
        <BankPicker current={bank} defaultBank={defaultBank} onPick={(banks) => {
            if (!onPickBank(banks)) notifyStorage(ACTIVE_BANK_SAVE_FAILED);
          }}
          onImportSuccess={onImportSuccess} onBankChanged={onBankChanged} onClose={() => setShowPicker(false)} />
      )}

      {showSettings && (
        <Settings settings={settings} onSave={onSaveSettings} onClose={() => setShowSettings(false)}
          onOpenGuide={() => setShowGuide(true)} />
      )}

      {showTutorial && view === 'menu' && <Tutorial onDone={onTutorialDone} onStart={() => handleStart('normal')} />}

      {showStreak && streak && (
        <StreakCalendar streak={streak} onClose={() => setShowStreak(false)} />
      )}

      {showGuide && <BankGuide onClose={() => setShowGuide(false)} />}

      {showStats && <StatsPanel bank={bank} onClose={() => setShowStats(false)} />}

      {showGen && (
        <AiGenerate settings={settings}
          onGenerated={(b) => {
            saveBank(b);
            return onPickBank([b]);
          }}
          onClose={() => setShowGen(false)} />
      )}

      {toast && (
        <div className="fixed bottom-8 left-1/2 -translate-x-1/2 w-max max-w-[calc(100%-2rem)] px-5 py-3 rounded-xl bg-accent text-accent-fg text-sm font-bold tracking-wider z-50" role="status">
          {toast}
        </div>
      )}
    </>
  );
}
