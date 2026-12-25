// src/lib/ai/gemini.ts
// [Echo] Gemini 供應商實作
// 直接從瀏覽器呼叫 Gemini API(key 存使用者本機,適用「各自填 key」情境)

import type { AIProvider } from './types';

const GEMINI_MODEL = 'gemini-3.6-flash'; // 有免費方案,適合即時生題/詳解
const GEMINI_FALLBACK = 'gemini-flash-latest'; // 上面的型號被 Google 停用(404)時才用
const TIMEOUT_MS = 90_000;
const PASTE_HINT = '也可以改用「匯入題庫」，把 AI 的回覆貼回來。';

interface GeminiReply {
  candidates?: { finishReason?: string; content?: { parts?: { text?: string; thought?: boolean }[] } }[];
  promptFeedback?: { blockReason?: string };
}

const call = (model: string, prompt: string, apiKey: string, signal: AbortSignal) =>
  fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
    body: JSON.stringify({
      contents: [{ parts: [{ text: prompt }] }],
      // 少想一點,出題和詳解才不會等太久;備援型號不一定支援同樣的設定,所以不帶
      ...(model === GEMINI_MODEL && { generationConfig: { thinkingConfig: { thinkingLevel: 'low' } } }),
    }),
    signal,
  });

async function errorMessage(res: Response): Promise<string> {
  if (res.status === 400) {
    // Key 無效和請求格式錯都是 400,要看 details 裡的 reason 才分得出來
    const body = await res.json().catch(() => null);
    const details: unknown = body?.error?.details;
    const badKey = Array.isArray(details) && details.some(d => d?.reason === 'API_KEY_INVALID');
    return badKey ? 'API Key 無效，請到設定重新貼上。' : 'AI 看不懂這次的請求，請換個內容再試。';
  }
  if (res.status === 401 || res.status === 403) return '這把 API Key 不能使用 Gemini，請到 Google AI Studio 檢查或換一把。';
  if (res.status === 404) return `Google 已停用 Echo 使用的 AI 模型，請等 Echo 更新。${PASTE_HINT}`;
  if (res.status === 429) return '已達 API 使用上限，請稍後再試。';
  if (res.status >= 500) return 'Google 的 AI 現在很忙，請過幾分鐘再試。';
  return `AI 服務錯誤 (${res.status})`;
}

function readText(data: GeminiReply): string {
  const candidate = data?.candidates?.[0];
  // 寫到一半被截斷的題庫不能用,有文字也算失敗
  if (candidate?.finishReason === 'MAX_TOKENS') throw new Error('AI 的回覆太長被截斷了，請減少題數或內容再試。');
  const text = (candidate?.content?.parts ?? [])
    .filter(part => !part.thought)
    .map(part => part.text ?? '')
    .join('');
  if (text.trim()) return text;
  const blocked = data?.promptFeedback?.blockReason || (candidate?.finishReason && candidate.finishReason !== 'STOP');
  throw new Error(blocked ? 'AI 拒絕回答這段內容，請換個內容再試。' : 'AI 沒有回傳內容，請再試一次。');
}

export const geminiProvider: AIProvider = {
  name: 'Gemini',
  async generate(prompt: string, apiKey: string): Promise<string> {
    const key = apiKey.trim();
    if (!key) throw new Error('尚未設定 API Key');
    // 夾到中文或換行的 Key 放不進請求標頭,先擋下,免得被當成斷網
    if (!/^[\x21-\x7e]+$/.test(key)) throw new Error('API Key 無效，請到設定重新貼上。');

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
    let res: Response;
    let data: GeminiReply;
    try {
      res = await call(GEMINI_MODEL, prompt, key, controller.signal);
      if (res.status === 404) res = await call(GEMINI_FALLBACK, prompt, key, controller.signal);
      if (!res.ok) throw new Error(await errorMessage(res));
      data = await res.json();
    } catch (error) {
      if (controller.signal.aborted) throw new Error('AI 太久沒有回應，請再試一次，或減少題數。');
      if (error instanceof TypeError) throw new Error('連不到 AI，請檢查網路再試。');
      if (error instanceof SyntaxError) throw new Error('AI 的回覆讀不懂，請再試一次。');
      throw error;
    } finally {
      clearTimeout(timer);
    }
    return readText(data);
  },
};
