// src/lib/parseBankJson.ts
// [Echo] 寬容的題庫 JSON 解析
// AI 產出的檔案常夾帶 markdown 圍欄或註解行,先清掉再解析;
// 真的壞掉時回報「第幾行、哪段文字」讓使用者好修

export interface ParseResult {
  ok: boolean;
  data?: unknown;
  error?: string;
  broken?: number;   // 有幾段不完整、讀不出來(其他段照樣讀)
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

/**
 * AI 常把程式碼裡的雙引號原封不動放進字串（例如 "df.groupby("A")"），JSON 會壞掉。
 * 針對每一行 `"鍵": "值",` 或陣列裡的 `"值",`，把值裡面沒跳脫的雙引號補上跳脫。
 */
function repairInnerQuotes(text: string): string {
  return text.split('\n').map(line => {
    const m = line.match(/^(\s*(?:"[^"\\]*"\s*:\s*)?)"(.*)"(\s*,?\s*)$/);
    if (!m) return line;
    const [, head, body, tail] = m;
    if (!/(^|[^\\])"/.test(body)) return line;
    return `${head}"${body.replace(/(^|[^\\])"/g, '$1\\"').replace(/(^|[^\\])"/g, '$1\\"')}"${tail}`;
  }).join('\n');
}

/** 從某個 { 開始，找到配對的 }（略過字串內容） */
function matchObject(text: string, start: number): string | null {
  let depth = 0, inString = false, escaped = false;
  for (let i = start; i < text.length; i++) {
    const c = text[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (c === '\\') escaped = true;
      else if (c === '"') inString = false;
      continue;
    }
    if (c === '"') inString = true;
    else if (c === '{') depth++;
    else if (c === '}') { depth--; if (depth === 0) return text.slice(start, i + 1); }
  }
  return null;
}

/**
 * 從每個 { 往下找完整的題庫物件；可容忍多餘的 {、夾在中間的說明文字。
 * 位置只會往前走。找完後剩下的文字裡若還有題庫欄位，就是有一段沒讀出來，要讓使用者知道。
 */
function extractBanks(text: string): { found: unknown[]; broken: number } {
  const found: unknown[] = [];
  let rest = '';
  let from = 0;
  for (;;) {
    const start = text.indexOf('{', from);
    if (start < 0) break;
    const segment = matchObject(text, start);
    let bank: unknown = null;
    if (segment && /"(bankId|questions)"\s*:/.test(segment)) {
      try { bank = JSON.parse(segment); } catch { /* 這個 { 不完整，試下一個 */ }
    }
    const isBank = bank !== null && Array.isArray((bank as { questions?: unknown }).questions);
    const next = isBank ? start + segment!.length : start + 1;
    if (isBank) { found.push(bank); rest += text.slice(from, start); } else rest += text.slice(from, next);
    from = next;
  }
  rest += text.slice(from);
  const left = (field: string) => rest.match(new RegExp(`"${field}"\\s*:`, 'g'))?.length ?? 0;
  // 沒照格式的一段:只有題目沒有外框,或整段用了彎引號、單引號
  const loose = /["'“”‘’]questions?["'“”‘’]\s*[:：]/.test(rest) ? 1 : 0;
  return { found, broken: Math.max(left('bankId'), left('questions'), loose) };
}

/** AI 回覆的常見毛病一次修：註解、圍欄、未跳脫的引號、多份接在一起 */
function parseLoose(raw: string): { data: unknown; broken?: number } | null {
  const fixed = repairInnerQuotes(raw.replace(/<!--[\s\S]*?-->/g, '').replace(/```[a-zA-Z]*/g, ''));
  try { return { data: JSON.parse(fixed.trim()) }; } catch { /* 繼續嘗試切分 */ }
  const { found, broken } = extractBanks(fixed);
  if (found.length > 0) return { data: found.length === 1 ? found[0] : found, broken };
  const parts = splitTopLevelObjects(fixed);
  if (parts.length < 2) return null;
  try { return { data: parts.map(part => JSON.parse(part)) }; } catch { return null; }
}

export function parseBankJson(raw: string): ParseResult {
  try { return { ok: true, data: JSON.parse(raw) }; } catch { /* 試用原有的容錯解析 */ }
  const cleaned = cleanup(raw);

  try {
    return { ok: true, data: JSON.parse(cleaned) };
  } catch (e) {
    const loose = parseLoose(raw);
    if (loose) return { ok: true, ...loose };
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
