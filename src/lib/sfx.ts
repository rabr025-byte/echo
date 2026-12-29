// src/lib/sfx.ts
// [Echo] 音效 — 用瀏覽器即時合成，沒有音檔。任何失敗都安靜略過，不影響答題。

type Note = [freq: number, at: number, length: number, level?: number];

// 五聲音階：連擊越高，答對的音越高，到頂就停
const SCALE = [523.25, 587.33, 659.25, 783.99, 880, 1046.5];
const VOLUME = 0.16;

const right = (combo: number): Note[] => {
  if (combo > 0 && combo % 5 === 0) return [[783.99, 0, 0.12], [1046.5, 0.06, 0.12], [1318.5, 0.12, 0.14], [1568, 0.18, 0.17, 0.8]];
  const base = SCALE[Math.min(Math.max(combo, 1), SCALE.length) - 1];
  return [[base, 0, 0.14], [base * 1.5, 0.08, 0.24, 0.8]];
};
const wrong: Note[] = [[196, 0, 0.26, 0.9]];
const passed: Note[] = [[523.25, 0, 0.22], [659.25, 0.12, 0.22], [783.99, 0.24, 0.5]];
const best: Note[] = [[523.25, 0, 0.2], [659.25, 0.1, 0.2], [783.99, 0.2, 0.2], [1046.5, 0.3, 0.6], [1318.5, 0.3, 0.6, 0.5]];

let on = false;
let ctx: AudioContext | null = null;
let playing: GainNode | null = null;

// 只能在使用者點擊時呼叫；來電或切到背景後，下一次點擊會再接上
function wake() {
  try {
    if (!ctx || ctx.state === 'closed') {
      // 跟著手機的靜音鍵，也不打斷正在播的音樂
      const session = (navigator as { audioSession?: { type: string } }).audioSession;
      if (session) session.type = 'ambient';
      ctx = new AudioContext();
    }
    if (ctx.state !== 'running') return ctx.resume().catch(() => {});
  } catch { ctx = null; }
  return Promise.resolve();
}

function stop() {
  const old = playing;
  playing = null;
  if (!ctx || !old) return;
  try {
    old.gain.setTargetAtTime(0, ctx.currentTime, 0.006);
    setTimeout(() => old.disconnect(), 60);
  } catch { /* 已經停了 */ }
}

function sound(notes: Note[]) {
  // 還沒接上就放棄這一聲，不留到之後才響
  if (!ctx || ctx.state !== 'running') return;
  try {
    stop();
    const out = ctx.createGain();
    out.gain.value = VOLUME;
    out.connect(ctx.destination);
    playing = out;
    const start = ctx.currentTime + 0.005;
    for (const [freq, at, length, level = 1] of notes) {
      const osc = ctx.createOscillator();
      const env = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.value = freq;
      env.gain.setValueAtTime(0.0001, start + at);
      env.gain.exponentialRampToValueAtTime(level, start + at + 0.012);
      env.gain.exponentialRampToValueAtTime(0.0001, start + at + length);
      osc.connect(env);
      env.connect(out);
      osc.start(start + at);
      osc.stop(start + at + length + 0.02);
    }
  } catch { /* 沒有聲音也能繼續 */ }
}

const play = (notes: Note[]) => { if (on) sound(notes); };

export const sfx = {
  right: (combo: number) => play(right(combo)),
  wrong: () => play(wrong),
  end: (great: boolean) => play(great ? best : passed),
  stop,
  // 打開開關時先聽一聲，還沒儲存也聽得到
  preview: () => { void wake().then(() => sound(right(1))); },
  set(value: boolean) {
    on = value;
    if (!on) stop();
  },
};

export function listenForSound() {
  const tap = () => { if (on) void wake(); };
  const visibility = () => {
    if (!ctx) return;
    if (document.hidden) { stop(); void ctx.suspend().catch(() => {}); }
    else if (on) void wake();
  };
  document.addEventListener('click', tap, true);
  document.addEventListener('visibilitychange', visibility);
  return () => {
    document.removeEventListener('click', tap, true);
    document.removeEventListener('visibilitychange', visibility);
  };
}
