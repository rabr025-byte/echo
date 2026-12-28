// src/lib/joinImport.ts
// [Echo] 匯入 AI 回覆:逐題檢查、把分段接起來。原則:一題都不能無聲消失。
import type { QuestionBank } from '../types/bank';
import { mergeBanks, stripPartMark } from './composeBank';
import { validateBank } from './validateBank';

type Loose = Record<string, unknown>;

/** 有問題的題目挑出來說明是第幾題,其他照樣匯入。 */
export function keepUsable(raw: unknown): { bank?: QuestionBank; errors: string[] } {
  const whole = validateBank(raw);
  if (whole.ok) return { bank: whole.bank, errors: [] };
  const list = (raw as Loose | null)?.questions;
  if (!Array.isArray(list) || list.length === 0) return { errors: whole.errors };

  const used = new Set<string>();
  const errors: string[] = [];
  const questions = list.flatMap((item: unknown, i) => {
    const one = validateBank({ ...(raw as Loose), questions: [item] });
    if (!one.ok) {
      const text = String((item as Loose | null)?.question ?? '').trim();
      const why = one.errors.map(e => e.replace(/^第 1 題的?/, '')).join('、');
      errors.push(`第 ${i + 1} 題${text ? `「${text.slice(0, 16)}${text.length > 16 ? '…' : ''}」` : ''}沒有匯入:${why}`);
      return [];
    }
    // 題號重複只是編號問題,補序號就好
    const question = one.bank!.questions[0];
    let id = String(question.id);
    for (let n = 2; used.has(id); n++) id = `${question.id}-${n}`;
    used.add(id);
    return [{ ...question, id }];
  });
  // 題庫本身缺 bankId 等欄位時,每一題都會失敗,直接說原因
  if (questions.length === 0) return { errors: whole.errors };
  return { bank: { ...(raw as unknown as QuestionBank), questions }, errors };
}

/** AI 在 JSON 裡說「還有沒輸出的題目」和「略過了哪些題」;讀完就拿掉,不存進題庫。 */
export function takeNotes(bank: QuestionBank): { bank: QuestionBank; more: boolean; skipped: string[] } {
  const { more, skipped, ...rest } = bank as QuestionBank & { more?: unknown; skipped?: unknown };
  return {
    bank: rest,
    more: more === true || more === 'true',
    skipped: Array.isArray(skipped) ? skipped.map(item => String(item).trim()).filter(Boolean) : [],
  };
}

const baseId = (id: string) => id.replace(/[-_]?part\d+$/i, '');

/**
 * 一批匯入的題庫和已存的接起來。
 * - 檔案:同一個 bankId 是使用者改好的新版,照舊取代。
 * - 貼上:同一個 bankId 是下一段,接上去;但名稱不同、題號又重疊時是另一份教材,分開存。
 */
export function joinImport(banks: QuestionBank[], saved: QuestionBank[], replaces = false): QuestionBank[] {
  const results: QuestionBank[] = [];
  const name = (bank: QuestionBank) => stripPartMark(bank.displayName) || bank.displayName;
  for (const bank of banks) {
    const pool = [...results, ...saved.filter(old => !results.some(done => done.bankId === old.bankId))];
    const same = pool.find(old => old.bankId === bank.bankId);
    let joined = bank;
    if (same) {
      const ids = new Set(same.questions.map(q => String(q.id)));
      const continues = name(same) === name(bank) || !bank.questions.some(q => ids.has(String(q.id)));
      if (results.includes(same) || !replaces) {
        if (continues) joined = { ...mergeBanks([same, bank]), bankId: same.bankId };
        else {
          let id = bank.bankId;
          for (let n = 2; pool.some(old => old.bankId === id); n++) id = `${bank.bankId}-v${n}`;
          joined = { ...bank, bankId: id };
        }
      }
    } else {
      const match = pool.find(old => baseId(old.bankId) === baseId(bank.bankId));
      if (match) joined = { ...mergeBanks([match, bank]), bankId: match.bankId };
    }
    const at = results.findIndex(done => done.bankId === joined.bankId);
    if (at >= 0) results[at] = joined; else results.push(joined);
  }
  return results;
}
