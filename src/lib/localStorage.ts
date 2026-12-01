// 讀寫失敗時保留原值，讓畫面仍可使用。
export const SAVE_FAILED = '儲存失敗，請確認瀏覽器的儲存空間。';
class InvalidStorageData extends Error {}

export const STORAGE_NOTICE = 'echo-storage-notice';

export function notifyStorage(message: string) {
  window.dispatchEvent(new CustomEvent(STORAGE_NOTICE, { detail: message }));
}

export function readLocal<T>(read: () => T, fallback: T): T {
  try { return read(); } catch { return fallback; }
}

export function writeLocal(write: () => void, message = SAVE_FAILED): boolean {
  try { write(); return true; } catch (error) {
    notifyStorage(error instanceof InvalidStorageData ? '既有資料無法讀取，本次變更未儲存。' : message);
    return false;
  }
}

export const isObject = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value);

export function readJson<T>(key: string, fallback: T, valid: (value: unknown) => value is T): T {
  const raw = localStorage.getItem(key);
  if (raw === null) return fallback;
  let value: unknown;
  try { value = JSON.parse(raw); } catch { throw new InvalidStorageData(); }
  if (!valid(value)) throw new InvalidStorageData();
  return value;
}
