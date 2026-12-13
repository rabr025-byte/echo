// src/lib/parseBankJson.ts
// [Echo] 寬容的題庫 JSON 解析
// AI 產出的檔案常夾帶 markdown 圍欄或註解行,先清掉再解析;
// 真的壞掉時回報「第幾行、哪段文字」讓使用者好修

export interface ParseResult {
  ok: boolean;
  data?: unknown;
  error?: string;
}

/** 移除 markdown 圍欄與整行註解(# 或 // 開頭),但不動字串內容 */
function cleanup(raw: string): string {
  let t = raw.trim();

  // 去掉 ```json ... ``` 圍欄
  t = t.replace(/^```[a-zA-Z]*\s*/, '').replace(/```\s*$/, '');

  // 逐行處理:清掉夾雜的說明文字與註解
  // 判斷依據:含雙引號的行必定是 JSON 內容,原封不動保留;
  // 不含雙引號的行只可能是結構符號或註解,因此只留下結構字元
  const lines = t.split('\n');
  const kept = lines.map(line => {
    if (line.includes('"')) return line;
    return line.replace(/[^[\]{},:\s]/g, '').trim();
  });
  t = kept.join('\n').trim();

  // 清掉開頭多餘的逗號(註解被移除後可能留下 ,[ 或 [ ,)
  t = t.replace(/^\[\s*,/, '[').replace(/,\s*\]$/, ']');

  return t;
}

/** 由字元位置換算行號與該行內容,方便使用者定位 */
function locate(text: string, pos: number) {
  const before = text.slice(0, pos);
  const line = before.split('\n').length;
  const lineText = text.split('\n')[line - 1] ?? '';
  const snippet = lineText.trim().slice(0, 60);
  return { line, snippet };
}

/**
 * AI 分段回覆常把多個 JSON 物件接在一起（中間夾說明文字或 ``` 圍欄）。
 * 逐字掃描、略過字串內容，切出每一個最外層的 { ... }。
 */
function splitTopLevelObjects(text: string): string[] {
  const parts: string[] = [];
  let depth = 0, start = -1, inString = false, escaped = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (c === '\\') escaped = true;
      else if (c === '"') inString = false;
      continue;
    }
    if (c === '"') { if (depth > 0) inString = true; continue; }
    if (c === '{') { if (depth === 0) start = i; depth++; }
    else if (c === '}' && depth > 0) { depth--; if (depth === 0 && start >= 0) { parts.push(text.slice(start, i + 1)); start = -1; } }
  }
  return parts;
}

/** 兩個以上的題庫物件都能讀，就當成同一套題的多批回覆，回傳陣列（之後會合併成一份） */
function parseConcatenated(raw: string): unknown[] | null {
  const parts = splitTopLevelObjects(raw.replace(/```[a-zA-Z]*/g, ''));
  if (parts.length < 2) return null;
  const data: unknown[] = [];
  for (const part of parts) {
    try { data.push(JSON.parse(part)); }
    catch {
      try { data.push(JSON.parse(cleanup(part))); } catch { return null; }
    }
  }
  return data;
}

export function parseBankJson(raw: string): ParseResult {
  try { return { ok: true, data: JSON.parse(raw) }; } catch { /* 試用原有的容錯解析 */ }
  const cleaned = cleanup(raw);

  try {
    return { ok: true, data: JSON.parse(cleaned) };
  } catch (e) {
    const multi = parseConcatenated(raw);
    if (multi) return { ok: true, data: multi };
    const msg = e instanceof Error ? e.message : String(e);
    // 從錯誤訊息抓出字元位置(各瀏覽器格式略有差異)
    const m = msg.match(/position (\d+)/i);
    if (m) {
      const { line, snippet } = locate(cleaned, Number(m[1]));
      return {
        ok: false,
        error: `JSON 格式錯誤(第 ${line} 行附近):${snippet}\n`
          + '常見原因:題目文字裡有沒跳脫的雙引號("),或檔案中夾帶了註解、說明文字。',
      };
    }
    return {
      ok: false,
      error: 'JSON 格式錯誤。常見原因:題目文字裡有沒跳脫的雙引號("),'
        + '或檔案中夾帶註解、說明文字;若是自己合併多批內容,也可能少了逗號或中括號。',
    };
  }
}
