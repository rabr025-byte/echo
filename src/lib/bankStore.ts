// 題庫持久化，沿用 echo:banks 和 echo:activeBank。
import type { QuestionBank } from '../types/bank';
import { readLocal } from './localStorage';
import { validateBank } from './validateBank';

const BANKS_KEY = 'echo:banks';
const ACTIVE_KEY = 'echo:activeBank';
export const BANK_READ_FAILED = '部分題庫資料無法讀取，原始資料已保留。';

function readBankList(): unknown[] {
  const raw = localStorage.getItem(BANKS_KEY);
  if (raw === null) return [];
  const list: unknown = JSON.parse(raw);
  if (!Array.isArray(list)) throw new Error(BANK_READ_FAILED);
  return list;
}

function isUsableBank(value: unknown): value is QuestionBank {
  return validateBank(value).ok;
}

export function loadBanks(onInvalid?: () => void): QuestionBank[] {
  const list = readLocal(readBankList, null);
  const banks = list?.filter(isUsableBank) ?? [];
  if (!list || banks.length !== list.length) onInvalid?.();
  return banks;
}

function updateBanks(update: (list: unknown[]) => unknown[]): QuestionBank[] {
  const current = readLocal(readBankList, null);
  if (!current) throw new Error('題庫資料無法讀取，這次變更未儲存。');
  const list = update(current);
  try { localStorage.setItem(BANKS_KEY, JSON.stringify(list)); } catch {
    throw new Error('題庫儲存失敗，請確認瀏覽器的儲存空間。');
  }
  return list.filter(isUsableBank);
}

// 一批只寫一次，容量不足時整批保留原狀。
export function saveBanks(banks: QuestionBank[]): QuestionBank[] {
  return updateBanks(list => {
    for (const bank of banks) {
      list = list.filter(b => !isUsableBank(b) || b.bankId !== bank.bankId);
      list.push(bank);
    }
    return list;
  });
}

export const saveBank = (bank: QuestionBank) => saveBanks([bank]);

export function deleteBank(bankId: string) {
  const banks = updateBanks(list => list.filter(b => !isUsableBank(b) || b.bankId !== bankId));
  // 只清除這個題庫的已知 key，避免誤刪 ID 以「bankId:」開頭的另一個題庫。
  const cleanupOk = readLocal(() => {
    const suffixes = ['stats', 'mistakes', 'records', 'ghost:normal', 'ghost:hard',
      'ghost:speed', 'ghost:sudden_death', 'ghost:essay'];
    for (const suffix of suffixes) localStorage.removeItem(`echo:${bankId}:${suffix}`);
    if (localStorage.getItem(ACTIVE_KEY) === bankId) localStorage.removeItem(ACTIVE_KEY);
    return true;
  }, false);
  return { banks, cleanupOk };
}

export const getActiveBankId = () => readLocal(() => localStorage.getItem(ACTIVE_KEY), null);
export const setActiveBankId = (bankId: string) => readLocal(() => {
  localStorage.setItem(ACTIVE_KEY, bankId);
  return true;
}, false);
export const ACTIVE_BANK_SAVE_FAILED = '目前選用的題庫未能記住。';

export function storageUsage(): number {
  return readLocal(() => {
    let total = 0;
    for (const k of Object.keys(localStorage)) {
      total += (localStorage.getItem(k)?.length ?? 0) + k.length;
    }
    return Math.round((total / 1024 / 1024) * 100) / 100;
  }, 0);
}
