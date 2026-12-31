// src/components/BankPicker.tsx
// [Echo] 題庫管理 — 切換已存題庫、複選一起練習、刪除題庫;匯入在 ImportFlow
import { useEffect, useRef, useState } from 'react';
import type { QuestionBank } from '../types/bank';
import { loadBanks, deleteBank, storageUsage } from '../lib/bankStore';
import { ArrowUpRight, Trash2, X, Square, CheckSquare } from 'lucide-react';
import { notifyStorage } from '../lib/localStorage';
import { Modal } from './Modal';
import '../styles/visual-bank.css';

interface Props {
  current: QuestionBank;
  defaultBank: QuestionBank | null;   // 內建預設題庫(不可刪除)
  onPick: (banks: QuestionBank[]) => void;   // 可回傳多份(複選一起測驗)
  onImport: () => void;
  onClose: () => void;
}

export const BankPicker = ({ current, defaultBank, onPick, onImport, onClose }: Props) => {
  const [errors, setErrors] = useState<string[]>([]);
  const [saved, setSaved] = useState<QuestionBank[]>(() => loadBanks());
  const [confirmDel, setConfirmDel] = useState<string>('');
  const [picked, setPicked] = useState<Set<string>>(new Set());   // 複選:一起測驗的題庫
  const errorRef = useRef<HTMLDivElement>(null);
  const confirmTimer = useRef<ReturnType<typeof setTimeout>>();
  useEffect(() => () => clearTimeout(confirmTimer.current), []);

  useEffect(() => {
    if (errors.length) errorRef.current?.scrollIntoView({ block: 'nearest' });
  }, [errors]);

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

  const handleDelete = (bankId: string) => {
    clearTimeout(confirmTimer.current);                    // 上一次的倒數不能取消這一次的確認
    if (confirmDel !== bankId) {
      setConfirmDel(bankId);
      confirmTimer.current = setTimeout(() => setConfirmDel(''), 3000);
      return;
    }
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
        {pendingDel && <p role="alert" className="bank-delete-note">進度和錯題都會刪</p>}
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

        <button type="button" onClick={onImport} className="import-main bank-import" data-testid="bank-import">
          匯入題庫<ArrowUpRight size={18} aria-hidden="true" />
        </button>

        {errorBox}

        <p className="bank-storage-note">
          已使用約 {storageUsage()} MB(瀏覽器上限約 5 MB)
        </p>
      </div>
    </Modal>
  );
};
