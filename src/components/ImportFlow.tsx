// src/components/ImportFlow.tsx
// [Echo] 匯入題庫 — 一次只出現現在要做的那件事:交給 Gemini → 匯入回覆 → 完成
import { useEffect, useRef, useState, type MouseEvent } from 'react';
import type { QuestionBank } from '../types/bank';
import { loadBanks, saveBanks, ACTIVE_BANK_SAVE_FAILED } from '../lib/bankStore';
import { ArrowLeft, ArrowUpRight, Check, ClipboardList, TriangleAlert, Upload } from 'lucide-react';
import { mergeBanks } from '../lib/composeBank';
import { dropNotes, joinImport, keepUsable, readNotes } from '../lib/joinImport';
import { validateBank } from '../lib/validateBank';
import { parseBankJson } from '../lib/parseBankJson';
import { COPY_PROMPT, EXAM_PROMPT } from './BankGuide';
import { buildPrompt, clearPending, copyNow, isLastCopied, isSampleBank, readPending, rememberCopied, savePending, type ImportKind } from '../lib/importPrompt';
import { Modal } from './Modal';
import '../styles/visual-bank.css';

interface Props {
  onSwitch: (bank: QuestionBank) => boolean;   // 存好就先切過去,之後怎麼關都不會停在舊題庫
  onClose: () => void;
}

interface Problem { title: string; lines: string[]; offerMake?: boolean }
interface Arrived { banks: QuestionBank[]; more: boolean; skipped: string[]; problems: string[] }

export const ImportFlow = ({ onSwitch, onClose }: Props) => {
  const [pending] = useState(readPending);
  const [screen, setScreen] = useState<'send' | 'reply' | 'done'>(pending ? 'reply' : 'send');
  const [kind, setKind] = useState<ImportKind>(pending?.kind ?? 'copy');
  const [ai, setAi] = useState(pending?.ai ?? 'AI');
  const [next, setNext] = useState(pending?.next ?? false);       // 在等下一批
  const [problem, setProblem] = useState<Problem | null>(null);
  const [pasteText, setPasteText] = useState('');
  const [manualPaste, setManualPaste] = useState(false);
  const [notes, setNotes] = useState('');                        // 只留在畫面上,不存檔
  const [copyStatus, setCopyStatus] = useState('');
  const [copyByHand, setCopyByHand] = useState('');              // 不能自動複製時,給使用者手動複製
  const [arrived, setArrived] = useState<Arrived | null>(null);
  const readyText = useRef('');
  const fileInput = useRef<HTMLInputElement>(null);
  const problemRef = useRef<HTMLDivElement>(null);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const shown = useRef(screen);
  const alive = useRef(true);                                    // 關掉後才複製好、才讀到的，都不算數

  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);

  useEffect(() => { problemRef.current?.scrollIntoView({ block: 'nearest' }); }, [problem]);

  // 換畫面時從頭看起,讀螢幕的人也會聽到新標題
  useEffect(() => {
    if (shown.current === screen) return;
    shown.current = screen;
    titleRef.current?.focus({ preventScroll: true });
    titleRef.current?.closest('.import-sheet')?.scrollTo(0, 0);
  }, [screen]);

  // 內容換了,先前的「已複製」就不算數
  const resetCopy = () => { readyText.current = ''; setCopyStatus(''); setCopyByHand(''); };
  const chooseKind = (value: ImportKind) => { setKind(value); resetCopy(); };

  const close = () => { clearPending(); onClose(); };
  const goBack = () => {
    setProblem(null);
    if (screen !== 'reply') { close(); return; }
    if (manualPaste) { setManualPaste(false); return; }
    clearPending();
    resetCopy();
    setNext(false);
    setScreen('send');
  };

  const waitForReply = (name: string) => {
    savePending({ kind, ai: name, next: false });
    setAi(name);
    setNext(false);
    setProblem(null);
    setManualPaste(false);
    // 等瀏覽器先把連結打開,再換掉這個畫面
    setTimeout(() => { resetCopy(); setScreen('reply'); }, 0);
  };

  // 指令和筆記一次複製好,同一下點擊接著打開 AI
  const copyForAi = (event: MouseEvent<HTMLElement>, opens?: string) => {
    const text = buildPrompt(kind === 'copy' ? COPY_PROMPT : EXAM_PROMPT, notes);
    setCopyByHand('');
    const ready = readyText.current === text;
    readyText.current = '';                                // 只算一次:之後剪貼簿可能已換成 AI 的回覆
    if (ready && opens) { waitForReply(opens); return; }   // 上一下已複製好,這一下直接打開
    rememberCopied(text);
    if (copyNow(text, event.currentTarget.closest('dialog') ?? document.body)) { waitForReply(opens ?? 'AI'); return; }
    event.preventDefault();                                // 還沒複製成功,先不離開
    const write = navigator.clipboard?.writeText(text) ?? Promise.reject(new Error('no clipboard'));
    write.then(() => {
      if (!alive.current) return;
      if (!opens) { waitForReply('AI'); return; }
      readyText.current = text;
      setCopyStatus(`已複製。再按一次就會打開 ${opens}。`);
    }).catch(() => {
      setCopyStatus('這個瀏覽器不能自動複製。請長按下面的文字，全選後複製，再按「我已經有回覆」。');
      setCopyByHand(text);
    });
  };

  // 檔案與貼上內容共用同一條:parse → validate → merge → save 管線。
  const importTexts = (items: { label: string; text: string }[], fromFile = false, initialErrors: string[] = []) => {
    setProblem(null);
    const okBanks: QuestionBank[] = [];
    const allErrors: string[] = [...initialErrors];
    let more = false;
    const skipped: string[] = [];
    let empty = false;     // AI 照抄時找不到現成題目
    let ownCopy = false;   // 貼回來的是第 1 步複製的內容,不是 AI 的回覆

    for (const item of items) {
      const { label, text } = item;
      if (isLastCopied(text)) { ownCopy = true; continue; }
      const pr = parseBankJson(text);
      if (!pr.ok) { allErrors.push(`${label}:${pr.error}`); continue; }
      if (pr.broken) allErrors.push(`${items.length > 1 ? `${label}:` : ''}有 ${pr.broken} 段回覆不完整，沒有匯入。請回 AI 重新複製那一段`);
      const parsed = pr.data;

      const rawBanks = Array.isArray(parsed) ? parsed : [parsed];
      // 同一個檔案裡的多份通常是 AI 分批輸出的同一套題,合併成一份
      const validInFile: QuestionBank[] = [];
      rawBanks.forEach((raw, i) => {
        const said = readNotes(raw);
        const result = keepUsable(raw);
        const prefix = items.length > 1 || rawBanks.length > 1
          ? `${label}${rawBanks.length > 1 ? ` 第 ${i + 1} 份` : ''}:` : '';
        if (result.bank && isSampleBank(result.bank)) { ownCopy = true; return; }
        more = said.more;                                  // 以最後一段為準
        skipped.push(...said.skipped);
        const blank = (raw as { questions?: unknown[] } | null)?.questions?.length === 0;
        if (blank) empty = true;
        if (blank && (said.more || said.skipped.length > 0)) return;   // 整段都被略過,下面會說明
        result.errors.forEach(e => allErrors.push(prefix + e));
        if (result.bank) validInFile.push(dropNotes(result.bank));
      });
      if (validInFile.length > 0) okBanks.push(mergeBanks(validInFile));
    }

    if (okBanks.length === 0) {
      if (skipped.length > 0) allErrors.unshift(`這段沒有可以匯入的題目。AI 略過 ${skipped.length} 題：${skipped.slice(0, 12).join('、')}`);
      if (more) allErrors.push('還有題目。回 AI 輸入「繼續」，再複製新的回覆回來匯入。');
      const copying = !fromFile && !ownCopy && !more && kind === 'copy';
      if (ownCopy) setProblem({ title: '你複製的是剛才的指令', lines: ['切回 AI 的對話，複製它的完整回覆，再回來匯入。', ...allErrors] });
      else if (copying && empty && skipped.length === 0) setProblem({ title: '檔案裡沒有現成的題目', lines: ['可以改成讓 AI 用這份教材出題。'], offerMake: true });
      else setProblem({ title: '這次沒有匯入', lines: allErrors.length ? allErrors : ['沒有找到可用的題庫'], offerMake: copying });
      return;
    }

    // AI 沒照格式、只在文字裡寫「尚有後續」時也認得
    if (!fromFile && /尚有後續/.test(items[items.length - 1]?.text.slice(-200) ?? '')) more = true;
    okBanks.splice(0, okBanks.length, ...joinImport(okBanks, loadBanks(), fromFile));

    try {
      const bad = okBanks.find(bank => !validateBank(bank).ok);
      if (bad) throw new Error(`《${bad.displayName}》接起來後有問題，沒有儲存。請重新複製整份回覆。`);
      saveBanks(okBanks);
      if (!onSwitch(okBanks[0])) allErrors.push(ACTIVE_BANK_SAVE_FAILED);
      setPasteText('');
      setManualPaste(false);
      setArrived({ banks: okBanks, more, skipped, problems: allErrors });
      if (more) savePending({ kind, ai, next: true }); else clearPending();
      setScreen('done');
    } catch (e) {
      setProblem({ title: '沒有存起來', lines: [e instanceof Error ? e.message : '儲存失敗'] });
    }
  };

  // 支援一次選取多個檔案;每個檔案可以是單一題庫或多題庫陣列
  const handleFiles = async (files: FileList) => {
    const items: { label: string; text: string }[] = [];
    const readErrors: string[] = [];
    for (const file of Array.from(files)) {
      const text = await file.text().catch(() => null);
      if (text === null) readErrors.push(`${file.name}:讀取失敗`);
      else items.push({ label: file.name, text });
    }
    if (items.length > 0) importTexts(items, true, readErrors);
    else if (readErrors.length > 0) setProblem({ title: '這次沒有匯入', lines: readErrors });
  };

  // 一鍵：讀剪貼簿裡的 AI 回覆直接匯入；讀不到（權限或瀏覽器不支援）就改成手動貼上
  const handleClipboardImport = async () => {
    setProblem(null);
    let text = '';
    try { text = await navigator.clipboard.readText(); } catch { text = ''; }
    if (!alive.current) return;
    if (!text.trim()) {
      setManualPaste(true);
      setProblem({ title: '讀不到剪貼簿', lines: ['長按下面的框，選「貼上」，就會直接匯入。'] });
      return;
    }
    importTexts([{ label: '剪貼簿內容', text }]);
  };

  const handlePasteImport = () => {
    if (!pasteText.trim()) {
      setProblem({ title: '框裡還沒有東西', lines: ['請先把 AI 的完整回覆貼到下面的框裡。'] });
      return;
    }
    importTexts([{ label: '貼上的內容', text: pasteText }]);
  };

  const switchToMake = () => {
    clearPending();
    setProblem(null);
    setManualPaste(false);
    setPasteText('');
    setNext(false);
    chooseKind('make');
    setScreen('send');
  };

  const problemBox = problem && (
    <div ref={problemRef} className="bank-error import-problem" role="alert">
      <b><TriangleAlert size={18} aria-hidden="true" />{problem.title}</b>
      <ul>
        {problem.lines.slice(0, 10).map((line, i) => <li key={i}>{line}</li>)}
        {problem.lines.length > 10 && <li>…還有 {problem.lines.length - 10} 個問題</li>}
      </ul>
      {problem.offerMake && <button type="button" onClick={switchToMake} className="import-make">檔案只有教材？改成 AI 出題</button>}
    </div>
  );

  const lacking = arrived && (arrived.problems.some(line => line !== ACTIVE_BANK_SAVE_FAILED) || arrived.skipped.length > 0);

  return (
    <Modal className="bank-overlay fixed inset-0 flex-col" titleId="import-title" onClose={goBack} onForceClose={close}>
      <div className="import-sheet max-w-md mx-auto w-full overflow-y-auto safe-bottom">
        <header className="import-bar">
          <button type="button" onClick={goBack} className="bank-close" aria-label={screen === 'reply' ? '回上一步' : '關閉匯入題庫'}><ArrowLeft size={20} aria-hidden="true" /></button>
          <h2 id="import-title">匯入題庫</h2>
        </header>

        {screen === 'send' && (
          <section className="import-body" data-testid="import-send">
            <h3 ref={titleRef} tabIndex={-1} className="import-title">交給 Gemini</h3>
            {problemBox}
            <span className="import-label" id="bank-kind-label">檔案內容</span>
            <div className="bank-kinds" role="group" aria-labelledby="bank-kind-label">
              <button type="button" aria-pressed={kind === 'copy'} onClick={() => chooseKind('copy')} className="bank-kind"><b>已有題目</b><span>AI 照抄</span></button>
              <button type="button" aria-pressed={kind === 'make'} onClick={() => chooseKind('make')} className="bank-kind"><b>只有教材</b><span>AI 出題</span></button>
            </div>
            <p className="import-text">到 Gemini 貼上指令、加 PDF 或照片、送出。{kind === 'copy' && '答案在另一份檔案？一起附上。'}</p>
            <p className="import-hint">檔案會傳給 Google，不會傳給 Echo。</p>
            <a href="https://gemini.google.com/" target="_blank" rel="noopener noreferrer"
              onClick={e => copyForAi(e, 'Gemini')} className="import-main bank-copy-open">複製指令並開啟 Gemini<ArrowUpRight size={18} aria-hidden="true" /></a>
            <p role="status" className="import-text bank-copy-status">{copyStatus}</p>
            {copyByHand && <textarea readOnly value={copyByHand} rows={4} className="bank-paste bank-copy-hand"
              aria-label="要貼給 AI 的文字" onFocus={e => e.currentTarget.select()} />}
            <button type="button" onClick={() => { setProblem(null); setScreen('reply'); }} className="import-quiet import-have-reply">我已經有回覆</button>

            <details className="import-other">
              <summary><span><b>其他匯入方式</b><span>貼文字、ChatGPT、題庫檔上傳</span></span></summary>
              <label className="bank-paste-label" htmlFor="bank-notes">{kind === 'copy' ? '題目和答案' : '筆記或課文'}（會跟指令一起複製）</label>
              <textarea id="bank-notes" value={notes} onChange={e => { setNotes(e.target.value); resetCopy(); }}
                className="bank-paste bank-notes" rows={4} />
              <div className="bank-prompt-buttons">
                <a href="https://chatgpt.com/" target="_blank" rel="noopener noreferrer"
                  onClick={e => copyForAi(e, 'ChatGPT')} className="bank-prompt-button bank-open-chatgpt">複製並打開 ChatGPT ↗</a>
                <button type="button" onClick={e => copyForAi(e)} className="bank-prompt-button">只複製</button>
              </div>
              <button type="button" onClick={() => fileInput.current?.click()} className="bank-action">
                <Upload size={16} aria-hidden="true" /> 已有題庫檔？上傳
              </button>
            </details>
            <input ref={fileInput} type="file" accept=".json,application/json" multiple hidden
              onChange={event => {
                const files = event.target.files;
                if (files?.length) void handleFiles(files);
                event.target.value = '';
              }} />
          </section>
        )}

        {screen === 'reply' && (
          <section className="import-body" data-testid="import-reply">
            {!problem && <span className="import-icon" aria-hidden="true"><ClipboardList size={22} /></span>}
            <h3 ref={titleRef} tabIndex={-1} className="import-title">匯入 {ai} 的回覆</h3>
            {problemBox}
            {!problem && <p className="import-text">{next
              ? `回 ${ai} 原對話送出「繼續」，複製新的回覆，再回來匯入。`
              : `等 ${ai} 寫完，複製完整回覆，再回來匯入。`}</p>}
            {manualPaste ? <>
              <label className="bank-paste-label" htmlFor="bank-paste">{ai} 的回覆（貼上就會匯入）</label>
              <textarea id="bank-paste" value={pasteText} placeholder="長按這裡貼上"
                onChange={e => setPasteText(e.target.value)}
                onPaste={e => {
                  const text = e.clipboardData.getData('text');
                  if (text.trim()) { e.preventDefault(); setPasteText(text); importTexts([{ label: '貼上的內容', text }]); }
                }}
                className="bank-paste" rows={5} />
              <button type="button" onClick={handlePasteImport} className="import-main bank-paste-secondary">匯入</button>
            </> : <>
              <button type="button" onClick={() => void handleClipboardImport()} className="import-main bank-paste-submit">匯入回覆</button>
              <p className="import-hint">iPhone 跳出「貼上」時，點它就好。</p>
              <button type="button" onClick={() => { setProblem(null); setManualPaste(true); }} className="import-quiet import-by-hand">改用手動貼上</button>
            </>}
          </section>
        )}

        {screen === 'done' && arrived && (
          <section className="import-body bank-arrived" data-testid="import-done">
            <span className="import-icon" aria-hidden="true"><Check size={22} /></span>
            <h3 ref={titleRef} tabIndex={-1} className="import-title">{arrived.more ? '匯入成功' : lacking ? '匯入了，有幾題沒進來' : '全部匯入成功'}</h3>
            {arrived.banks.map(bank => (
              <div key={bank.bankId} className="import-saved"><b>{bank.displayName}</b><span>現在有 {bank.questions.length} 題</span></div>
            ))}
            {arrived.problems.length > 0 && <ul className="bank-arrived-problems">
              {arrived.problems.slice(0, 10).map((line, i) => <li key={i}>{line}</li>)}
              {arrived.problems.length > 10 && <li>…還有 {arrived.problems.length - 10} 個問題</li>}
            </ul>}
            {arrived.skipped.length > 0 && <p className="import-text">AI 略過 {arrived.skipped.length} 題：{arrived.skipped.slice(0, 12).join('、')}{arrived.skipped.length > 12 && '…'}</p>}
            {arrived.more ? <>
              <p className="import-text">後面還有題目。回 {ai} 原對話送出「繼續」，複製新的回覆。</p>
              <button type="button" onClick={() => { setNext(true); setScreen('reply'); }} className="import-main import-next">還有題目，繼續</button>
              <button type="button" onClick={close} className="import-quiet import-finish">先用這份題庫練習</button>
            </> : <>
              <p className="import-hint">請核對題數，並抽查答案。</p>
              <button type="button" onClick={close} className="import-main import-finish">用這份題庫練習</button>
            </>}
          </section>
        )}
      </div>
    </Modal>
  );
};
