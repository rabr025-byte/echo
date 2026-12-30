// 每個題庫的進度、錯題和紀錄分開儲存。
import type { QuestionBank } from '../types/bank';
import { isObject, readJson, readLocal, writeLocal } from './localStorage';

export interface QStat { correct: number; wrong: number; }
export interface MistakeEntry { id: string; timestamp: string; }
export interface GameRecord {
  date: string; score: number; total: number;
  mode: string; time: number; points: number;
}

const key = (bankId: string, type: string) => `echo:${bankId}:${type}`;

const isStats = (value: unknown): value is Record<string, QStat> =>
  isObject(value) && Object.values(value).every(stat =>
    isObject(stat) && typeof stat.correct === 'number' && typeof stat.wrong === 'number');
const isMistakes = (value: unknown): value is MistakeEntry[] =>
  Array.isArray(value) && value.every(entry => isObject(entry) &&
    (typeof entry.id === 'string' || typeof entry.id === 'number'));
const isRecords = (value: unknown): value is GameRecord[] =>
  Array.isArray(value) && value.every(entry => isObject(entry) &&
    ['date', 'mode'].every(field => typeof entry[field] === 'string') &&
    ['score', 'total', 'time', 'points'].every(field => typeof entry[field] === 'number' || entry[field] === undefined));

export const loadStats = (bankId: string) => readLocal(() => readJson(key(bankId, 'stats'), {}, isStats), {});
// 戰績圖鑑用：依題目順序列出每題的對錯次數，沒作答過的是 undefined。只讀不寫。
// 組合題庫的進度記在各題的來源題庫，要回那裡查（和錯題本同一作法）。
export const loadQuestionStats = (bank: QuestionBank): (QStat | undefined)[] => {
  const cache = new Map<string, Record<string, QStat>>();
  const statsOf = (bankId: string) => {
    if (!cache.has(bankId)) cache.set(bankId, loadStats(bankId));
    return cache.get(bankId)!;
  };
  return bank.questions.map(q => statsOf(q.sourceBankId ?? bank.bankId)[q.sourceQuestionId ?? q.id]);
};
export const saveStat = (bankId: string, qId: string, correct: boolean) => writeLocal(() => {
  const k = key(bankId, 'stats');
  const stats = readJson(k, {}, isStats);
  const cur = Object.prototype.hasOwnProperty.call(stats, qId) ? stats[qId] : { correct: 0, wrong: 0 };
  if (correct) cur.correct++; else cur.wrong++;
  localStorage.setItem(k, JSON.stringify({ ...stats, [qId]: cur }));
});

export const loadMistakes = (bankId: string) => readLocal(() => readJson(key(bankId, 'mistakes'), [], isMistakes), []);
export const addMistake = (bankId: string, qId: string) => writeLocal(() => {
  const k = key(bankId, 'mistakes');
  const list = readJson(k, [], isMistakes);
  if (!list.some(m => m.id === qId)) {
    list.push({ id: qId, timestamp: new Date().toISOString() });
    localStorage.setItem(k, JSON.stringify(list));
  }
});

export const loadRecords = (bankId: string) => readLocal(() => readJson(key(bankId, 'records'), [], isRecords), []);
export const addRecord = (bankId: string, rec: GameRecord) => writeLocal(() => {
  const k = key(bankId, 'records');
  const list = readJson(k, [], isRecords);
  list.unshift(rec);
  localStorage.setItem(k, JSON.stringify(list.slice(0, 50)));
});
