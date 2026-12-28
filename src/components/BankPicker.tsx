// src/components/BankPicker.tsx
// [Echo] 題庫管理 — 切換已存題庫、上傳新題庫(自動儲存)、刪除題庫
import { useEffect, useRef, useState, type MouseEvent } from 'react';
import type { QuestionBank } from '../types/bank';
import { validateBank } from '../lib/validateBank';
import { loadBanks, saveBanks, deleteBank, storageUsage } from '../lib/bankStore';
import { Trash2, Upload, X, Square, CheckSquare } from 'lucide-react';
import { mergeBanks } from '../lib/composeBank';
import { parseBankJson } from '../lib/parseBankJson';
import { EXAM_PROMPT, LIFE_PROMPT } from './BankGuide';
import { buildPrompt, copyNow, isLastCopied, isSampleBank, rememberCopied } from '../lib/importPrompt';
import { notifyStorage } from '../lib/localStorage';
import { Modal } from './Modal';
import '../styles/visual-bank.css';

interface Props {
  current: QuestionBank;
  defaultBank: QuestionBank | null;   // 內建預設題庫(不可刪除)
  onPick: (banks: QuestionBank[]) => void;   // 可回傳多份(複選一起測驗)
  onImportSuccess: (bank: QuestionBank) => void;
  onClose: () => void;
}

export const BankPicker = ({ current, defaultBank, onPick, onImportSuccess, onClose }: Props) => {
  const [errors, setErrors] = useState<string[]>([]);
  const [saved, setSaved] = useState<QuestionBank[]>(() => loadBanks());
  const [confirmDel, setConfirmDel] = useState<string>('');
  const [picked, setPicked] = useState<Set<string>>(new Set());   // 複選:一起測驗的題庫
  const [pasteText, setPasteText] = useState('');
  const [notes, setNotes] = useState('');                        // 只留在畫面上,不存檔
  const [kind, setKind] = useState<'exam' | 'life'>('exam');
  const [copyStatus, setCopyStatus] = useState('');
  const [copyByHand, setCopyByHand] = useState('');              // 不能自動複製時,給使用者手動複製
  const readyText = useRef('');
  const fileInput = useRef<HTMLInputElement>(null);
  const errorRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (errors.length) errorRef.current?.scrollIntoView({ block: 'nearest' });
  }, [errors]);

  // 第 1 步:指令和筆記一次複製好,同一下點擊接著打開 AI
  const copyForAi = (event: MouseEvent<HTMLElement>, opens?: string) => {
    const text = buildPrompt(kind === 'exam' ? EXAM_PROMPT : LIFE_PROMPT, notes);
    const next = `到 ${opens ?? 'AI'} 長按輸入框 → 貼上${notes.trim() ? '' : '，附上你的檔案'} → 送出。`;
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
  const importTexts = (items: { label: string; text: string }[], initialErrors: string[] = []) => {
    setErrors([]);
    const okBanks: QuestionBank[] = [];
    const allErrors: string[] = [...initialErrors];
    let ownCopy = false;   // 貼回來的是第 1 步複製的內容,不是 AI 的回覆

    for (const item of items) {
      const { label, text } = item;
      if (isLastCopied(text)) { ownCopy = true; continue; }
      const pr = parseBankJson(text);
      if (!pr.ok) { allErrors.push(`${label}:${pr.error}`); continue; }
      const parsed = pr.data;

      const rawBanks = Array.isArray(parsed) ? parsed : [parsed];
      // 同一個檔案裡的多份通常是 AI 分批輸出的同一套題,合併成一份
      const validInFile: QuestionBank[] = [];
      rawBanks.forEach((raw, i) => {
        const result = validateBank(raw);
        const prefix = items.length > 1 || rawBanks.length > 1
          ? `${label}${rawBanks.length > 1 ? ` 第 ${i + 1} 份` : ''}:` : '';
        if (result.ok && isSampleBank(result.bank!)) ownCopy = true;
        else if (result.ok) validInFile.push(result.bank!);
        else result.errors.forEach(e => allErrors.push(prefix + e));
      });
      if (validInFile.length > 0) okBanks.push(mergeBanks(validInFile));
    }

    if (okBanks.length === 0) {
      if (ownCopy) allErrors.unshift('這裡面沒有 AI 出的題目。請到 AI 那邊複製它的完整回覆，再回來匯入。');
      setErrors(allErrors.length ? allErrors : ['沒有找到可用的題庫']);
      return;
    }

    // 分段回覆一段一段貼：bankId 去掉 -partN 後相同，就接到已存的那份題庫，不另開新題庫
    const baseId = (id: string) => id.replace(/[-_]?part\d+$/i, '');
    const existing = loadBanks();
    const joined = okBanks.map(bank => {
      const match = existing.find(b => baseId(b.bankId) === baseId(bank.bankId) && b.bankId !== bank.bankId)
        ?? existing.find(b => b.bankId === baseId(bank.bankId) && b.bankId !== bank.bankId);
      if (!match) return bank;
      const merged = mergeBanks([match, bank]);
      return { ...merged, bankId: match.bankId };
    });
    okBanks.splice(0, okBanks.length, ...joined);

    try {
      setSaved(saveBanks(okBanks));
      const imported = okBanks[0];
      if (allErrors.length > 0) {
        setErrors([`已匯入 ${okBanks.length} 份。請確認以下未匯入的內容。`, ...allErrors]);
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
    if (items.length > 0) importTexts(items, readErrors);
    else if (readErrors.length > 0) setErrors(readErrors);
  };

  // 一鍵：讀剪貼簿裡的 ChatGPT 回覆直接匯入；讀不到（權限或瀏覽器不支援）就改用下方的框手動貼上
  const [manualPaste, setManualPaste] = useState(false);
  const handleClipboardImport = async () => {
    setErrors([]);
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
    if (!pasteText.trim()) {
      setErrors(['請先把 ChatGPT 的完整回覆貼到上面的框裡']);
      return;
    }
    importTexts([{ label: '貼上的內容', text: pasteText }]);
  };

  const handleDelete = (bankId: string) => {
    if (confirmDel !== bankId) { setConfirmDel(bankId); setTimeout(() => setConfirmDel(''), 3000); return; }
    setConfirmDel('');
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
      <div key={bank.bankId} className={`bank-row ${isPicked ? 'is-picked' : ''} ${isCurrent ? 'is-current' : ''}`}>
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
          <button onClick={() => handleDelete(bank.bankId)}
            className={`bank-delete active:scale-95 transition-all ${pendingDel ? 'is-pending' : ''}`}
            aria-label={pendingDel ? `確定刪除${bank.displayName}` : `刪除${bank.displayName}`}>
            {pendingDel ? <span>確定刪除?</span> : <Trash2 size={15} aria-hidden="true" />}
          </button>
        )}
      </div>
    );
  };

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
          <h3 id="bank-ai-title" className="bank-ai-summary">用你的筆記做題庫・2 步</h3>
          <p className="bank-step-status">AI 會照你的筆記出題。</p>
          <ol className="bank-steps">
            <li>
              <label className="bank-step-text" htmlFor="bank-notes">貼上你的筆記</label>
              <div className="bank-prompt-buttons" role="group" aria-label="筆記種類">
                <button type="button" aria-pressed={kind === 'exam'} onClick={() => { setKind('exam'); resetCopy(); }}
                  className="bank-prompt-button bank-kind">考試／課本</button>
                <button type="button" aria-pressed={kind === 'life'} onClick={() => { setKind('life'); resetCopy(); }}
                  className="bank-prompt-button bank-kind">生活／興趣</button>
              </div>
              <textarea id="bank-notes" value={notes} onChange={e => { setNotes(e.target.value); resetCopy(); }}
                className="bank-paste bank-notes" rows={4} aria-describedby="bank-notes-hint" placeholder="把課本重點、筆記貼在這裡" />
              <p id="bank-notes-hint" className="bank-step-status">按下面的按鈕就會複製好，到 AI 那邊貼上、送出。筆記是 PDF 或照片？這裡留空，到那邊再附上檔案。</p>
              <a href="https://chatgpt.com/" target="_blank" rel="noopener noreferrer"
                onClick={e => copyForAi(e, 'ChatGPT')} className="bank-copy-open">複製並打開 ChatGPT ↗</a>
              <div className="bank-prompt-buttons">
                <a href="https://gemini.google.com/" target="_blank" rel="noopener noreferrer"
                  onClick={e => copyForAi(e, 'Gemini')} className="bank-prompt-button bank-open-chatgpt">複製並打開 Gemini ↗</a>
                <button type="button" onClick={e => copyForAi(e)} className="bank-prompt-button">只複製（用其他 AI）</button>
              </div>
              <p role="status" className="bank-step-status bank-copy-status">{copyStatus}</p>
              {copyByHand && <textarea readOnly value={copyByHand} rows={4} className="bank-paste bank-copy-hand"
                aria-label="要貼給 AI 的文字" onFocus={e => e.currentTarget.select()} />}
            </li>
            <li>
              <span className="bank-step-text">複製 AI 的回覆，回來按這裡</span>
              <button type="button" onClick={() => void handleClipboardImport()} className="bank-paste-submit">貼上回覆並匯入</button>
              <p className="bank-step-status">題目多時，AI 會分好幾段回覆。每段都複製回來按一次，會自動接成同一份題庫；全部一起貼上也可以。</p>
            </li>
          </ol>
          <details className="bank-manual" open={manualPaste} onToggle={e => setManualPaste((e.target as HTMLDetailsElement).open)}>
            <summary className="bank-manual-summary">改用手動貼上</summary>
            <label className="bank-paste-label" htmlFor="bank-paste">AI 的回覆（貼上後會自動匯入）</label>
            <textarea id="bank-paste" value={pasteText}
              onChange={e => setPasteText(e.target.value)}
              onPaste={e => {
                const text = e.clipboardData.getData('text');
                if (text.trim()) { e.preventDefault(); setPasteText(text); importTexts([{ label: '貼上的內容', text }]); }
              }}
              className="bank-paste" rows={4} />
            <button type="button" onClick={handlePasteImport} className="bank-paste-submit bank-paste-secondary">匯入貼上的題庫</button>
          </details>
        </section>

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

        {errors.length > 0 && (
          <div ref={errorRef} className="bank-error" role="alert">
            <ul>
              {errors.slice(0, 10).map((e, i) => <li key={i}>· {e}</li>)}
              {errors.length > 10 && <li>…還有 {errors.length - 10} 個問題</li>}
            </ul>
          </div>
        )}

        <p className="bank-storage-note">
          已使用約 {storageUsage()} MB(瀏覽器上限約 5 MB)
        </p>
      </div>
    </Modal>
  );
};
