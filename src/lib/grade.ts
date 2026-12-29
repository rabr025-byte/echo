// src/lib/grade.ts
// [Echo] 成績分級，結算畫面和結束音效共用
export function grade(pct: number, survived: boolean) {
  if (!survived) return { tier: 'fail', label: '挑戰結束', celebrate: 0 };
  if (pct === 100) return { tier: 'perfect', label: '完美', celebrate: 3 };
  if (pct >= 80) return { tier: 'great', label: '優異', celebrate: 2 };
  if (pct >= 60) return { tier: 'good', label: '通過', celebrate: 1 };
  return { tier: 'ok', label: '完成', celebrate: 0 };
}
