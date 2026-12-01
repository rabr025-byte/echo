// src/lib/daily.ts
// [Echo] 每日任務 — 每天 3 個小目標,全完成有慶祝
// key: echo:daily(全域,跨題庫)

import { isObject, readJson, readLocal, writeLocal } from './localStorage';

export interface DailyQuest {
  id: string;
  label: string;
  target: number;
  progress: number;
  done: boolean;
}

export interface DailyState {
  date: string;
  quests: DailyQuest[];
  allDone: boolean;
}

const KEY = 'echo:daily';

const todayStr = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

const freshQuests = (): DailyQuest[] => ([
  { id: 'correct10', label: '答對 10 題', target: 10, progress: 0, done: false },
  { id: 'combo5', label: '拿下一次 5 連擊', target: 1, progress: 0, done: false },
  { id: 'finish1', label: '完成 1 場挑戰', target: 1, progress: 0, done: false },
]);

const isDaily = (value: unknown): value is DailyState =>
  isObject(value) && typeof value.date === 'string' && Array.isArray(value.quests) &&
  value.quests.every(q => isObject(q) && typeof q.label === 'string' &&
    typeof q.progress === 'number' && typeof q.target === 'number');

const freshDaily = (): DailyState => ({ date: todayStr(), quests: freshQuests(), allDone: false });

function readToday(fresh: DailyState) {
  const data = readJson(KEY, fresh, isDaily);
  return data.date === fresh.date ? data : fresh;
}

export function loadDaily(): DailyState {
  const fresh = freshDaily();
  return readLocal(() => readToday(fresh), fresh);
}

// 回傳 true = 這次更新成功儲存，且首次達成全部任務。
export function updateDaily(event: 'correct' | 'combo5' | 'finish'): boolean {
  let justAll = false;
  const saved = writeLocal(() => {
    const d = readToday(freshDaily());
    if (d.allDone) return;
    for (const q of d.quests) {
      if (q.done) continue;
      if (event === 'correct' && q.id === 'correct10') q.progress++;
      if (event === 'combo5' && q.id === 'combo5') q.progress++;
      if (event === 'finish' && q.id === 'finish1') q.progress++;
      if (q.progress >= q.target) q.done = true;
    }
    justAll = d.quests.every(q => q.done);
    d.allDone = justAll;
    localStorage.setItem(KEY, JSON.stringify(d));
  });
  return saved && justAll;
}
