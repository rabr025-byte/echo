// src/lib/ai/parseReply.ts
// [Echo] 從 AI 回覆裡取出 JSON:去掉 ``` 圍欄和前後的說明文字

export function parseAiJson(raw: string): unknown {
  const start = raw.indexOf('{'), end = raw.lastIndexOf('}');
  try {
    return JSON.parse(raw.slice(start, end + 1));
  } catch {
    throw new Error('AI 回覆的格式不對，請再試一次。');
  }
}
