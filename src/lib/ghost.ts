// src/lib/ghost.ts
// [Echo] 幽靈對手 — 記錄每局「每一題答完的時間點」,下次同模式同題庫時,
// 上次的你變成幽靈進度,你跟過去的自己賽跑
// key: echo:{bankId}:ghost:{mode}

import { isObject, readJson, readLocal, writeLocal } from './localStorage';

export interface GhostRun {
  timestamps: number[];  // 第 i 題答完時的累計秒數
  score: number;
  total: number;
  date: string;
}

const key = (bankId: string, mode: string) => `echo:${bankId}:ghost:${mode}`;

const isGhost = (value: unknown): value is GhostRun =>
  isObject(value) && typeof value.score === 'number' && Array.isArray(value.timestamps) &&
  value.timestamps.every(time => typeof time === 'number');

export function loadGhost(bankId: string, mode: string): GhostRun | null {
  return readLocal(() => readJson(key(bankId, mode), null, isGhost), null);
}

// 分數優先，同分比速度；只有寫入成功才回報破紀錄。
export function saveGhostIfBetter(bankId: string, mode: string, run: GhostRun): boolean {
  let better = false;
  const saved = writeLocal(() => {
    const k = key(bankId, mode);
    const prev = readJson(k, null, isGhost);
    better = !prev || run.score > prev.score ||
      (run.score === prev.score && (run.timestamps[run.timestamps.length - 1] ?? Infinity) < (prev.timestamps[prev.timestamps.length - 1] ?? Infinity));
    if (better) localStorage.setItem(k, JSON.stringify(run));
  });
  return saved && better;
}
