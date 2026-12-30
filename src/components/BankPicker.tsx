// src/components/BankPicker.tsx
// [Echo] 題庫管理 — 切換已存題庫、上傳新題庫(自動儲存)、刪除題庫
import { useEffect, useRef, useState, type MouseEvent } from 'react';
import type { QuestionBank } from '../types/bank';
import { loadBanks, saveBanks, deleteBank, storageUsage } from '../lib/bankStore';
import { Trash2, Upload, X, Square, CheckSquare } from 'lucide-react';
import { mergeBanks } from '../lib/composeBank';
import { dropNotes, joinImport, keepUsable, readNotes } from '../lib/joinImport';
import { validateBank } from '../lib/validateBank';
import { parseBankJson } from '../lib/parseBankJson';
import { COPY_PROMPT, EXAM_PROMPT } from './BankGuide';
import { buildPrompt, copyNow, isLastCopied, isSampleBank, rememberCopied } from '../lib/importPrompt';
import { notifyStorage } from '../lib/localStorage';
import { Modal } from './Modal';
import '../styles/visual-bank.css';

interface Props {
  current: QuestionBank;
  defaultBank: QuestionBank | null;   // 內建預設題庫(不可刪除)
  onPick: (banks: QuestionBank[]) => void;   // 可回傳多份(複選一起測驗)
  onImportSuccess: (bank: QuestionBank) => void;
  onBankChanged: (bank: QuestionBank) => void;   // 使用中的題庫多了題目,但還沒離開這裡
  onClose: () => void;
}

export const BankPicker = ({ current, defaultBank, onPick, onImportSuccess, onBankChanged, onClose }: Props) => {
  const [errors, setErrors] = useState<string[]>([]);
  const [errorsAtReply, setErrorsAtReply] = useState(false);     // 按「匯入回覆」出的錯，顯示在那顆按鈕下面
  const [saved, setSaved] = useState<QuestionBank[]>(() => loadBanks());
  const [confirmDel, setConfirmDel] = useState<string>('');
  const [picked, setPicked] = useState<Set<string>>(new Set());   // 複選:一起測驗的題庫
  const [pasteText, setPasteText] = useState('');
  const [notes, setNotes] = useState('');                        // 只留在畫面上,不存檔
  const [kind, setKind] = useState<'copy' | 'make' | ''>('');
  const [copyStatus, setCopyStatus] = useState('');
  const [copyByHand, setCopyByHand] = useState('');              // 不能自動複製時,給使用者手動複製
  const [arrived, setArrived] = useState<{ bank: QuestionBank; more: boolean; skipped: string[]; problems: string[] } | null>(null);
  const readyText = useRef('');
  const arrivedRef = useRef<HTMLDivElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const errorRef = useRef<HTMLDivElement>(null);
  const confirmTimer = useRef<ReturnType<typeof setTimeout>>();
  useEffect(() => () => clearTimeout(confirmTimer.current), []);

  useEffect(() => {
    if (errors.length) errorRef.current?.scrollIntoView({ block: errorsAtReply ? 'center' : 'nearest' });
  }, [errors, errorsAtReply]);

  useEffect(() => { arrivedRef.current?.scrollIntoView({ block: 'nearest' }); }, [arrived]);

  // 第 1 步:指令和筆記一次複製好,同一下點擊接著打開 AI
  const copyForAi = (event: MouseEvent<HTMLElement>, opens?: string) => {
    const text = buildPrompt(kind === 'copy' ? COPY_PROMPT : EXAM_PROMPT, notes);
    const next = `到 ${opens ?? 'AI'} 貼上${notes.trim() ? '' : '、附上檔案'}、送出。等它寫完，再回來做第 3 步。`;
    setCopyByHand('');
    const ready = readyText.current === text;
    readyText.current = '';                                // 只算一次:之後剪貼簿可能已換成 AI 的回覆
    if (ready && opens) { setCopyStatus(`已複製。${next}`); return; }   // 上一下已複製好,這一下直接打開
    rememberCopied(text);
    if (copyNow(text, event.currentTarget.closest('dialog') ?? document.body)) {
      setCopyStatus(`已複製。${next}`);
      return;
    }
    event.preventDefault();                                // 還沒複製成功,先不離開
    const write = navigator.clipboard?.writeText(text) ?? Promise.reject(new Error('no clipboard'));
    write.then(() => {
      readyText.current = text;
      setCopyStatus(opens ? `已複製。再按一次就會打開 ${opens}。` : `已複製。${next}`);
    }).catch(() => {
      setCopyStatus('這個瀏覽器不能自動複製。請長按下面的文字，全選後複製。');
      setCopyByHand(text);
    });
  };

  // 內容換了,先前的「已複製」就不算數
  const resetCopy = () => { readyText.current = ''; setCopyStatus(''); setCopyByHand(''); };

  const allBanks = [...(defaultBank ? [defaultBank] : []), ...saved];
  const togglePick = (bankId: string) =>
    setPicked(prev => {
      const next = new Set(prev);
      if (next.has(bankId)) next.delete(bankId); else next.add(bankId);
      return next;
    });
  const startWithPicked = () => {
    const chosen = allBanks.filter(b => picked.has(b.bankId));
    if (chosen.length > 0) onPick(chosen);
  };

  // 檔案與貼上內容共用同一條:parse → validate → merge → save 管線。
  const importTexts = (items: { label: string; text: string }[], fromFile = false, initialErrors: string[] = []) => {
    setErrors([]);
    setArrived(null);
    const okBanks: QuestionBank[] = [];
    const allErrors: string[] = [...initialErrors];
    let more = false;
    const skipped: string[] = [];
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
        if (blank && (said.more || said.skipped.length > 0)) return;   // 整段都被略過,下面會說明
        result.errors.forEach(e => allErrors.push(prefix + e));
        if (result.bank) validInFile.push(dropNotes(result.bank));
      });
      if (validInFile.length > 0) okBanks.push(mergeBanks(validInFile));
    }

    if (okBanks.length === 0) {
      if (skipped.length > 0) allErrors.unshift(`這段沒有可以匯入的題目。AI 略過 ${skipped.length} 題：${skipped.slice(0, 12).join('、')}`);
      if (more) allErrors.push('還有題目。回 AI 輸入「繼續」，再複製新的回覆回來匯入。');
      if (ownCopy) allErrors.unshift('這裡面沒有 AI 出的題目。請到 AI 那邊複製它的完整回覆，再回來匯入。');
      setErrors(allErrors.length ? allErrors : ['沒有找到可用的題庫']);
      return;
    }

    // AI 沒照格式、只在文字裡寫「尚有後續」時也認得
    if (!fromFile && /尚有後續/.test(items[items.length - 1]?.text.slice(-200) ?? '')) more = true;
    okBanks.splice(0, okBanks.length, ...joinImport(okBanks, loadBanks(), fromFile));

    try {
      const bad = okBanks.find(bank => !validateBank(bank).ok);
      if (bad) throw new Error(`《${bad.displayName}》接起來後有問題，沒有儲存。請重新複製整份回覆。`);
      setSaved(saveBanks(okBanks));
      const imported = okBanks[0];
      setPasteText('');
      // 有話要說時留在這裡:還有下一批、有題目被略過、有題目匯不進來
      if (allErrors.length > 0 || more || skipped.length > 0) {
        setArrived({ bank: imported, more, skipped, problems: allErrors });
        okBanks.filter(bank => bank.bankId === current.bankId).forEach(onBankChanged);
        return;
      }
      onPick([imported]);
      onImportSuccess(imported);
    } catch (e) {
      setErrors([e instanceof Error ? e.message : '儲存失敗']);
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
    setErrorsAtReply(false);
    if (items.length > 0) importTexts(items, true, readErrors);
    else if (readErrors.length > 0) setErrors(readErrors);
  };

  // 一鍵：讀剪貼簿裡的 AI 回覆直接匯入；讀不到（權限或瀏覽器不支援）就改用下方的框手動貼上
  const [manualPaste, setManualPaste] = useState(false);
  const handleClipboardImport = async () => {
    setErrors([]);
    setErrorsAtReply(true);
    let text = '';
    try { text = await navigator.clipboard.readText(); } catch { text = ''; }
    if (!text.trim()) {
      setManualPaste(true);
      setErrors(['讀不到剪貼簿。請在下方的框長按「貼上」，會自動匯入。']);
      return;
    }
    importTexts([{ label: '剪貼簿內容', text }]);
  };

  const handlePasteImport = () => {
    setErrorsAtReply(false);
    if (!pasteText.trim()) {
      setErrors(['請先把 AI 的完整回覆貼到上面的框裡']);
      return;
    }
    importTexts([{ label: '貼上的內容', text: pasteText }]);
  };

  const handleDelete = (bankId: string) => {
    clearTimeout(confirmTimer.current);                    // 上一次的倒數不能取消這一次的確認
    if (confirmDel !== bankId) {
      setConfirmDel(bankId);
      confirmTimer.current = setTimeout(() => setConfirmDel(''), 3000);
      return;
    }
    setConfirmDel('');
    setErrorsAtReply(false);
    try {
      const { banks, cleanupOk } = deleteBank(bankId);
      setSaved(banks);
      setPicked(prev => new Set([...prev].filter(id => id !== bankId)));
      const notice = cleanupOk ? '' : '題庫已刪除，但部分相關資料無法清除。';
      // 刪掉的正是使用中的 → 切回預設題庫
      if (current.bankId === bankId && defaultBank) {
        onPick([defaultBank]);
        if (notice) notifyStorage(notice);
      } else setErrors(notice ? [notice] : []);
    } catch (e) {
      setErrors([e instanceof Error ? e.message : '題庫刪除失敗。']);
    }
  };

  const renderBank = (bank: QuestionBank, deletable: boolean) => {
    const isCurrent = bank.bankId === current.bankId;
    const isPicked = picked.has(bank.bankId);
    const pendingDel = confirmDel === bank.bankId;
    return (
      <div key={bank.bankId} className={`bank-row ${isPicked ? 'is-picked' : ''} ${isCurrent ? 'is-current' : ''} ${pendingDel ? 'is-deleting' : ''}`}>
        {/* 勾選:加入本次測驗 */}
        <button onClick={() => togglePick(bank.bankId)}
          className="bank-check active:scale-90 transition-transform"
          aria-label={`一起練習：${bank.displayName}`} aria-pressed={isPicked}>
          <span className="bank-check-box">
            {isPicked ? <CheckSquare size={18} /> : <Square size={18} />}
          </span>
        </button>

        {/* 點名稱 = 直接單獨使用這份 */}
        <button onClick={() => onPick([bank])} className="bank-row-main text-left active:scale-[0.98] transition-transform">
          <span className="bank-row-title">
            <span className="bank-letter" aria-hidden="true">{bank.displayName.slice(0, 1)}</span>
            <span className="bank-name">{bank.displayName}</span>
          </span>
          <span className="bank-row-meta">
            {bank.questions.length} 題
            {bank.questions.some(q => q.type === 'essay') && ' · 含申論'}
            <span className="bank-row-status">{isCurrent ? '目前使用' : '已儲存'}</span>
          </span>
        </button>

        {deletable && (
          <span className="bank-delete-slot">
            <button onClick={() => handleDelete(bank.bankId)}
              className={`bank-delete active:scale-95 transition-all ${pendingDel ? 'is-pending' : ''}`}
              aria-label={pendingDel ? `確定刪除${bank.displayName}` : `刪除${bank.displayName}`}>
              {pendingDel ? <span>確定刪除?</span> : <Trash2 size={15} aria-hidden="true" />}
            </button>
          </span>
        )}
        {pendingDel && <p role="alert" className="bank-delete-note">進度和錯題也會刪除</p>}
      </div>
    );
  };

  const errorBox = errors.length > 0 && (
    <div ref={errorRef} className="bank-error" role="alert">
      <ul>
        {errors.slice(0, 10).map((e, i) => <li key={i}>· {e}</li>)}
        {errors.length > 10 && <li>…還有 {errors.length - 10} 個問題</li>}
      </ul>
    </div>
  );

  return (
    <Modal className="bank-overlay fixed inset-0 flex-col justify-end" titleId="bank-title" onClose={onClose}>
      <div className="bank-sheet max-w-md mx-auto w-full p-5 pb-10 max-h-[88vh] overflow-y-auto safe-bottom">
        <div className="bank-grabber" aria-hidden="true" />
        <div className="bank-header flex justify-between items-start">
          <div>
            <h2 className="bank-heading" id="bank-title">題庫管理</h2>
            <p className="bank-subtitle">點題庫名稱切換，或勾選多份一起練習。</p>
          </div>
          <button onClick={onClose} className="bank-close" aria-label="關閉題庫管理"><X size={20} aria-hidden="true" /></button>
        </div>

        <div className="bank-list">
          {defaultBank && renderBank(defaultBank, false)}
          {saved.map(b => renderBank(b, true))}
        </div>

        {/* 複選後一起測驗 */}
        {picked.size > 0 && (
          <button onClick={startWithPicked}
            className="bank-picked-cta active:scale-[0.98] transition-transform">
            使用選取的 {picked.size} 份題庫
            <span>
              共 {allBanks.filter(b => picked.has(b.bankId)).reduce((n, b) => n + b.questions.length, 0)} 題
            </span>
          </button>
        )}

        <section className="bank-ai-card" aria-labelledby="bank-ai-title">
          <h3 id="bank-ai-title" className="bank-ai-summary">把題目放進 Echo</h3>
          <ol className="bank-steps">
            <li>
              <span className="bank-step-text" id="bank-kind-label">你手上有什麼？</span>
              <div className="bank-kinds" role="group" aria-labelledby="bank-kind-label">
                <button type="button" aria-pressed={kind === 'copy'} onClick={() => { setKind('copy'); resetCopy(); }}
                  className="bank-kind"><b>已有題目</b><span>AI 照抄</span></button>
                <button type="button" aria-pressed={kind === 'make'} onClick={() => { setKind('make'); resetCopy(); }}
                  className="bank-kind"><b>只有教材</b><span>AI 出題</span></button>
              </div>
            </li>
            <li>
              <span className="bank-step-text">交給 Gemini</span>
              {kind && <>
                <p className="bank-step-status">長按輸入框貼上 → 按＋加 PDF 或照片 → 送出。{kind === 'copy' && '答案在另一份檔案？一起附上。'}</p>
                <a href="https://gemini.google.com/" target="_blank" rel="noopener noreferrer"
                  onClick={e => copyForAi(e, 'Gemini')} className="bank-copy-open">複製指令並打開 Gemini ↗</a>
                <p role="status" className="bank-step-status bank-copy-status">{copyStatus}</p>
                {copyByHand && <textarea readOnly value={copyByHand} rows={4} className="bank-paste bank-copy-hand"
                  aria-label="要貼給 AI 的文字" onFocus={e => e.currentTarget.select()} />}
                <p className="bank-step-status">檔案會傳給 Google，不會傳給 Echo。</p>
                <details className="bank-manual bank-other">
                  <summary className="bank-manual-summary">貼文字，或用 ChatGPT</summary>
                  <label className="bank-paste-label" htmlFor="bank-notes">{kind === 'copy' ? '題目和答案' : '筆記或課文'}（會跟指令一起複製）</label>
                  <textarea id="bank-notes" value={notes} onChange={e => { setNotes(e.target.value); resetCopy(); }}
                    className="bank-paste bank-notes" rows={4} />
                  <div className="bank-prompt-buttons">
                    <a href="https://chatgpt.com/" target="_blank" rel="noopener noreferrer"
                      onClick={e => copyForAi(e, 'ChatGPT')} className="bank-prompt-button bank-open-chatgpt">複製並打開 ChatGPT ↗</a>
                    <button type="button" onClick={e => copyForAi(e)} className="bank-prompt-button">只複製</button>
                  </div>
                </details>
              </>}
            </li>
            <li>
              <span className="bank-step-text">等它寫完，複製回覆，回來匯入</span>
              <button type="button" onClick={() => void handleClipboardImport()} className="bank-paste-submit">匯入回覆</button>
              {errorsAtReply && errorBox}
              <p className="bank-step-status">iPhone 跳出「貼上」時，點它就好。</p>
              <details className="bank-manual" open={manualPaste} onToggle={e => setManualPaste((e.target as HTMLDetailsElement).open)}>
                <summary className="bank-manual-summary">改用手動貼上</summary>
                <label className="bank-paste-label" htmlFor="bank-paste">AI 的回覆（貼上後會自動匯入）</label>
                <textarea id="bank-paste" value={pasteText}
                  onChange={e => setPasteText(e.target.value)}
                  onPaste={e => {
                    const text = e.clipboardData.getData('text');
                    if (text.trim()) { e.preventDefault(); setErrorsAtReply(false); setPasteText(text); importTexts([{ label: '貼上的內容', text }]); }
                  }}
                  className="bank-paste" rows={4} />
                <button type="button" onClick={handlePasteImport} className="bank-paste-submit bank-paste-secondary">匯入貼上的題庫</button>
              </details>
            </li>
          </ol>
        </section>

        <div role="status">
          {arrived && (
            <div ref={arrivedRef} className="bank-arrived">
              <b>《{arrived.bank.displayName}》現在有 {arrived.bank.questions.length} 題</b>
              {arrived.problems.length > 0 && <ul className="bank-arrived-problems">
                {arrived.problems.slice(0, 10).map((e, i) => <li key={i}>{e}</li>)}
                {arrived.problems.length > 10 && <li>…還有 {arrived.problems.length - 10} 個問題</li>}
              </ul>}
              {arrived.more && <p>還有題目。回 AI 輸入「繼續」，再複製新的回覆，回來按「匯入回覆」。</p>}
              {arrived.skipped.length > 0 && <p>AI 略過 {arrived.skipped.length} 題：{arrived.skipped.slice(0, 12).join('、')}{arrived.skipped.length > 12 && '…'}</p>}
              <p>請核對題數，並抽查答案。</p>
              <button type="button" onClick={() => onPick([arrived.bank])} className="bank-prompt-button">用這份練習</button>
            </div>
          )}
        </div>

        <div className="bank-actions">
          <input ref={fileInput} type="file" accept=".json,application/json" multiple hidden
            onChange={event => {
              const files = event.target.files;
              if (files?.length) void handleFiles(files);
              event.target.value = '';
            }} />
          <button type="button" onClick={() => fileInput.current?.click()} className="bank-action">
            <Upload size={16} aria-hidden="true" /> 已有題庫檔？上傳
          </button>
        </div>

        {!errorsAtReply && errorBox}

        <p className="bank-storage-note">
          已使用約 {storageUsage()} MB(瀏覽器上限約 5 MB)
        </p>
      </div>
    </Modal>
  );
};
