// src/lib/settings.ts
// [Echo] AI 與偏好設定的儲存(存本機 localStorage)
import type { AISettings } from './ai/types';
import { DEFAULT_SETTINGS } from './ai/types';
import { isObject } from './localStorage';

const KEY = 'echo:settings';

export function loadSettings(): AISettings {
  try {
    const raw = localStorage.getItem(KEY);
    const data: unknown = raw ? JSON.parse(raw) : null;
    if (!isObject(data)) return DEFAULT_SETTINGS;
    const settings = { ...DEFAULT_SETTINGS, ...data };
    for (const key of Object.keys(DEFAULT_SETTINGS) as (keyof AISettings)[]) {
      if (typeof settings[key] !== typeof DEFAULT_SETTINGS[key]) Object.assign(settings, { [key]: DEFAULT_SETTINGS[key] });
    }
    if (!['midnight', 'paper', 'neon'].includes(settings.theme)) settings.theme = DEFAULT_SETTINGS.theme;
    return settings;
  } catch { return DEFAULT_SETTINGS; }
}

export function saveSettings(s: AISettings) {
  try { localStorage.setItem(KEY, JSON.stringify(s)); return true; } catch { return false; }
}
