#!/usr/bin/env node
// Echo 手機流程 smoke test。需要 Node 24+ 與 Chrome/Chromium。
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { access, mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir, homedir, platform } from 'node:os';
import { extname, join, resolve, sep } from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';

const args = process.argv.slice(2);
const arg = (name) => args.includes(name) ? args[args.indexOf(name) + 1] : undefined;
const ci = Boolean(process.env.CI);
const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Taipei' }).format(new Date());
const out = resolve(arg('--out') ?? (ci ? './smoke-artifacts' : join(homedir(), 'Library', 'Logs', 'echo-smoke')), day);
const remoteUrl = arg('--url');
const buildDir = arg('--build-dir') ?? (remoteUrl ? undefined : 'dist');
const nextMarker = '<meta name="echo-smoke-release" content="next">';
const sampleId = 'echo-sample-default';
const bank = {
  bankId: 'echo-smoke-tiny',
  displayName: 'Smoke 小題庫',
  name: 'Smoke 小題庫',
  questions: [{ id: 'tiny-1', question: '1 + 1 = ?', options: ['1', '2'], answer: 1, explanation: '基本加法' }],
};
const results = [];
await mkdir(out, { recursive: true });

async function until(check, description, timeout = 12000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    const value = await check();
    if (value) return value;
    await pause(100);
  }
  throw Error(`等待逾時：${description}`);
}

async function chromePath() {
  if (process.env.CHROME_PATH) return process.env.CHROME_PATH;
  if (platform() === 'darwin') {
    for (const name of ['Google Chrome', 'Chromium']) {
      const path = `/Applications/${name}.app/Contents/MacOS/${name}`;
      if (await access(path).then(() => true, () => false)) return path;
    }
  } else {
    for (const name of ['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser']) {
      const found = spawnSync('which', [name], { encoding: 'utf8' });
      if (found.status === 0) return found.stdout.trim();
    }
  }
  throw Error('找不到 Chrome；請設定 CHROME_PATH');
}

async function serveBuild(dir) {
  const root = resolve(dir);
  const html = await readFile(join(root, 'index.html'), 'utf8');
  const worker = await readFile(join(root, 'sw.js'), 'utf8');
  const entryPath = html.match(/<script type="module"[^>]*src="(\/assets\/[^"]+)"/)?.[1];
  assert.ok(entryPath, '建置缺少入口程式');
  const nextPath = entryPath.replace(/\.js$/, '-smoke-next.js');
  const nextHtml = html.replace(entryPath, nextPath).replace('</head>', `${nextMarker}</head>`);
  // 模擬新部署換了入口檔名，同時替換 worker 內嵌的離線頁。
  const nextWorker = worker.replace(/^(const CACHE = "[^"]+)"/, '$1-next"')
    .replace(entryPath, nextPath)
    .replace(/^const OFFLINE_HTML = .*;$/m, () => `const OFFLINE_HTML = ${JSON.stringify(nextHtml)};`);
  assert.ok(nextWorker.includes(nextPath), '新版 worker 缺少新版入口程式');
  const state = { unavailable: false, nextRelease: false };
  const types = {
    '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css',
    '.json': 'application/json', '.webmanifest': 'application/manifest+json',
    '.png': 'image/png', '.svg': 'image/svg+xml',
  };
  const server = createServer(async (request, response) => {
    if (state.unavailable) {
      response.writeHead(503).end();
      return;
    }
    try {
      const path = new URL(request.url, 'http://localhost').pathname;
      const file = path === '/' ? 'index.html' :
        state.nextRelease && path === nextPath ? entryPath.slice(1) : path.slice(1);
      const localPath = resolve(root, file);
      if (!localPath.startsWith(root + sep)) {
        response.writeHead(404).end();
        return;
      }
      let data = await readFile(localPath);
      if (state.nextRelease && file === 'sw.js') data = nextWorker;
      if (state.nextRelease && file === 'index.html') data = nextHtml;
      response.writeHead(200, { 'Content-Type': types[extname(file)] ?? 'application/octet-stream', 'Cache-Control': 'no-store' }).end(data);
    } catch {
      response.writeHead(404).end();
    }
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return { server, state, nextPath, url: `http://127.0.0.1:${server.address().port}` };
}

async function openPhone(url) {
  const chrome = await chromePath();
  const profile = await mkdtemp(join(tmpdir(), 'echo-smoke-'));
  const process = spawn(chrome, [
    '--headless=new', '--use-mock-keychain', '--no-first-run', '--disable-dev-shm-usage',
    '--remote-debugging-port=0', `--user-data-dir=${profile}`,
    ...(ci ? ['--no-sandbox'] : []), 'about:blank',
  ], { stdio: ['ignore', 'ignore', 'pipe'] });
  let startupError;
  let stderr = '';
  let socket;
  process.stderr.on('data', (chunk) => { stderr = (stderr + chunk).slice(-3000); });
  process.on('error', (error) => { startupError = error; });
  const exited = new Promise((done) => process.once('close', done));
  const close = async () => {
    socket?.close();
    process.kill();
    await Promise.race([exited, pause(1000)]);
    await rm(profile, { recursive: true, force: true });
  };
  try {
    const port = await until(async () => {
      if (startupError) throw startupError;
      if (process.exitCode !== null || process.signalCode !== null) {
        throw Error(`Chrome 在開啟網頁前退出（${process.exitCode ?? process.signalCode}）\n${stderr}`);
      }
      return (await readFile(join(profile, 'DevToolsActivePort'), 'utf8').catch(() => '')).split('\n')[0];
    }, 'Chrome 除錯連線');
    const pages = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
    socket = new WebSocket(pages.find((page) => page.type === 'page').webSocketDebuggerUrl);
    await until(() => socket.readyState === WebSocket.OPEN, 'Chrome WebSocket');
    let id = 0;
    let dialog = false;
    let pageLoads = 0;
    const errors = [];
    const pending = new Map();
    socket.addEventListener('message', ({ data }) => {
      const message = JSON.parse(data);
      const resolve = pending.get(message.id);
      if (resolve) {
        pending.delete(message.id);
        resolve(message);
      }
      if (message.method === 'Runtime.exceptionThrown') errors.push(message.params.exceptionDetails);
      if (message.method === 'Page.loadEventFired') pageLoads++;
      if (message.method === 'Page.javascriptDialogOpening') dialog = true;
      if (message.method === 'Page.javascriptDialogClosed') dialog = false;
    });
    const send = async (method, params = {}) => {
      const key = ++id;
      const timeout = setTimeout(() => pending.get(key)?.({ error: { message: `逾時：${method}` } }), 10000);
      try {
        const response = await new Promise((done) => {
          pending.set(key, done);
          socket.send(JSON.stringify({ id: key, method, params }));
        });
        if (response.error) throw Error(response.error.message);
        return response.result;
      } finally {
        clearTimeout(timeout);
        pending.delete(key);
      }
    };
    const run = async (expression) => {
      const value = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
      if (value.exceptionDetails) throw Error(value.exceptionDetails.exception?.description ?? '頁面執行失敗');
      return value.result.value;
    };
    const visible = (selector) => run(`(() => {
      const node = document.querySelector(${JSON.stringify(selector)});
      return Boolean(node?.checkVisibility());
    })()`);
    const see = (selector) => until(() => visible(selector), selector);
    const enabled = (selector) => until(() => run(`(() => {
      const el = document.querySelector(${JSON.stringify(selector)});
      return Boolean(el?.checkVisibility() && !el.matches(':disabled'));
    })()`), `可操作：${selector}`);
    const tap = async (selector) => {
      await enabled(selector);
      const target = await run(`(() => {
        const el = document.querySelector(${JSON.stringify(selector)});
        el.scrollIntoView({ block: 'center', behavior: 'instant' });
        const rect = el.getBoundingClientRect();
        const x = rect.x + rect.width / 2;
        const y = rect.y + rect.height / 2;
        if (!el.contains(document.elementFromPoint(x, y))) throw Error('觸控位置被擋住');
        return { x, y };
      })()`);
      await send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [target] });
      await send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    };
    const key = async (key, code, shift = false) => {
      const params = { key, code: key, windowsVirtualKeyCode: code, modifiers: shift ? 8 : 0 };
      await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...params });
      await send('Input.dispatchKeyEvent', { type: 'keyUp', ...params });
    };
    const txt = (selector) => run(`document.querySelector(${JSON.stringify(selector)})?.textContent.trim()`);
    const stored = (key) => run(`JSON.parse(localStorage.getItem(${JSON.stringify(key)}))`);
    const shot = async (name) => {
      const { data } = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
      await writeFile(join(out, `${name}.png`), Buffer.from(data, 'base64'));
    };
    const visit = async () => {
      const before = pageLoads;
      const loaded = await send('Page.navigate', { url });
      if (loaded.errorText) throw Error(loaded.errorText);
      await until(() => pageLoads > before, '頁面載入');
      await see('.menu-shell');
    };
    await send('Page.enable');
    await send('Runtime.enable');
    await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
    await send('Emulation.setTouchEmulationEnabled', { enabled: true });
    await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
    await visit();
    return { send, run, visible, see, enabled, tap, key, txt, stored, shot, close, visit, errors, hasDialog: () => dialog };
  } catch (error) {
    await close();
    throw error;
  }
}

const start = '[data-tour="start"]';
const option = (index) => `[data-testid="quiz-option-${index}"]`;
const question = '.quiz-question';
const next = '[data-testid="next-question"]';
const stats = '[data-testid="result-stats"]';
const menu = '[data-testid="result-menu"]';
const exit = '.quiz-exit';
const selectedTheme = '[aria-label$="主題"][aria-pressed="true"]';

async function answer(phone, answers, wrong = false) {
  await phone.enabled(option(0));
  const current = await phone.txt(question);
  const right = answers.get(current);
  assert.ok(Number.isInteger(right), `未知題目：${current}`);
  await phone.tap(option(wrong ? (right === 0 ? 1 : 0) : right));
  await phone.see(next);
  await phone.tap(next);
  return current;
}

async function layout(phone, selector) {
  await phone.see(selector);
  assert.equal(await phone.run(`(() => {
    const el = document.querySelector(${JSON.stringify(selector)});
    return el.scrollWidth <= el.clientWidth + 1 && document.documentElement.scrollWidth <= innerWidth + 1;
  })()`), true, `${selector} 200% 字體造成水平溢出`);
}

async function step(phone, name, fn) {
  try {
    await fn();
    await phone.shot(name);
    results.push({ name, status: 'PASS' });
    console.log(`PASS ${name}`);
  } catch (error) {
    await phone.shot(`FAIL-${name}`).catch(() => {});
    results.push({ name, status: 'FAIL', reason: error.message });
    throw error;
  }
}

async function play(phone, answers) {
  let missed;
  await step(phone, 'new-player-first-game', async () => {
    await phone.see('.tutorial-visual');
    await phone.tap('.tutorial-next');
    await phone.see(option(0));
    await phone.see('[data-testid="quiz-first-tip"]');
    await phone.shot('first-question');
    // 錯在第 6 題：最高連擊 5、最後連擊 4，兩個數字才分得開。
    for (let i = 0; i < 10; i++) {
      const asked = await answer(phone, answers, i === 5);
      if (i === 5) missed = asked;
    }
    await phone.see(stats);
    assert.match(await phone.txt('.result-caption'), /答對 9 \/ 10/);
    assert.equal((await phone.stored(`echo:${sampleId}:records`))[0].total, 10);
    assert.match(await phone.txt('.result-hero'), /第一個紀錄，下次來超越它/);
    assert.doesNotMatch(await phone.txt('.result-hero'), /超越了上次的自己/);
    assert.match(await phone.txt('[data-testid="result-best-combo"]'), /最高連擊\s*5$/);
    assert.equal(await phone.run('document.querySelectorAll(".result-missed-item").length'), 1);
    assert.equal(await phone.txt('.result-missed-question'), missed);
    const replayTop = () => phone.run(`document.querySelector('[data-testid="result-replay"]').getBoundingClientRect().top + scrollY`);
    const before = await replayTop();
    await phone.tap('.result-missed-item summary');
    await until(() => phone.run('document.querySelector(".result-missed-item").open'), '展開答錯的題');
    assert.match(await phone.txt('.result-missed-more'), /你選了：/);
    assert.equal(await replayTop(), before, '展開詳解時按鈕不能移動');
    await phone.run('document.documentElement.style.fontSize = "200%"');
    await layout(phone, '.result-shell');
    await phone.shot('large-text-missed');
    await phone.run('document.documentElement.style.removeProperty("font-size")');
  });

  await step(phone, 'daily-player-reviews-and-reopens', async () => {
    await phone.tap('[data-testid="result-mistakes"]');
    await phone.see(question);
    assert.equal(await phone.txt(question), missed);
    assert.equal(await phone.visible('[data-testid="quiz-first-tip"]'), false);
    await answer(phone, answers);
    await phone.see(stats);
    await phone.tap(menu);
    await phone.visit();
    assert.equal(await phone.visible('.tutorial-visual'), false);
    assert.match(await phone.txt('.menu-daily'), /全部完成/);
    assert.match(await phone.txt('[data-testid="menu-mistakes"]'), /1 題待複習/);
    assert.ok((await phone.stored('echo:streak')).current >= 1);
    await phone.tap('[data-testid="menu-mistakes"]');
    await phone.see(option(0));
    await phone.tap(option(answers.get(await phone.txt(question))));
    for (const accept of [false, true]) {
      await Promise.all([
        phone.tap(exit),
        (async () => {
          await until(phone.hasDialog, '離開確認');
          await phone.send('Page.handleJavaScriptDialog', { accept });
        })(),
      ]);
      if (!accept) await phone.see(next);
    }
    await phone.see(start);
  });

  await step(phone, 'second-round-beats-the-first', async () => {
    await phone.tap(start);
    for (let i = 0; i < 10; i++) await answer(phone, answers);
    await phone.see(stats);
    assert.match(await phone.txt('.result-hero'), /超越了上次的自己/);
    assert.match(await phone.txt('[data-testid="result-best-combo"]'), /最高連擊\s*10$/);
    assert.equal(await phone.visible('[data-testid="result-missed"]'), false);
    await phone.tap(menu);
    await phone.see(start);
  });

  await step(phone, 'paste-import-and-bank-isolation', async () => {
    const original = await phone.stored(`echo:${sampleId}:records`);
    const back = '.import-bar .bank-close';
    const openImport = async () => { await phone.tap('[data-tour="bank"]'); await phone.tap('[data-testid="bank-import"]'); await phone.see('[data-testid="import-send"]'); };
    const waiting = () => phone.see('[data-testid="import-reply"]');
    await phone.tap('[data-testid="menu-import"]');      // 首頁直接進匯入，不經過題庫管理
    await phone.see('[data-testid="import-send"]');
    // 交給 Gemini：指令和筆記一次複製，複製成功才打開 AI（測試時不真的離開）
    await phone.run(`(() => {
      window.__opened = [];
      window.__copyWorks = true;
      document.execCommand = () => { window.__copied = document.activeElement.value; return window.__copyWorks; };
      Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async () => { throw Error('blocked'); }, readText: async () => { throw Error('blocked'); } } });
      window.addEventListener('click', (event) => {
        const link = event.target.closest?.('a[target=_blank]');
        if (!link) return;
        if (!event.defaultPrevented) window.__opened.push(link.href);
        event.preventDefault();
      });
    })()`);
    assert.equal(await phone.run('document.querySelector(".bank-kind:first-child").ariaPressed'), 'true', '預選已有題目');
    await phone.shot('import-step-1');
    await phone.tap('.bank-copy-open');
    assert.match(await phone.run('window.__copied'), /照抄成刷題題庫 JSON/);
    await waiting();
    assert.match(await phone.txt('.import-title'), /匯入 Gemini 的回覆/);
    assert.equal(await phone.visible('.bank-copy-open'), false, '一次只出現一件事');
    await phone.shot('import-step-2');
    await phone.tap(back);
    await phone.run('window.__opened = []');
    await phone.tap('.bank-kind:last-child');
    await phone.tap('.import-other summary');
    await phone.tap('#bank-notes');
    await phone.send('Input.insertText', { text: '光合作用需要光、水和二氧化碳' });
    await phone.tap('.bank-copy-open');
    const copied = await phone.run('window.__copied');
    assert.match(copied, /製作刷題題庫 JSON/);
    assert.ok(copied.endsWith('光合作用需要光、水和二氧化碳'));
    assert.deepEqual(await phone.run('window.__opened'), ['https://gemini.google.com/']);
    await waiting();
    await phone.tap(back);
    await phone.tap('.bank-kind:last-child');
    // 第一種複製法失敗、第二種成功：第二下才打開；之後再按要重新複製
    await phone.run('window.__copyWorks = false; navigator.clipboard.writeText = async (text) => { window.__written = (window.__written ?? 0) + 1; }');
    for (const [opened, written] of [[1, 1], [2, 1], [2, 2]]) {
      await phone.tap('.bank-copy-open');
      await until(async () => (await phone.run('window.__opened')).length === opened && await phone.run('window.__written') === written, '複製成功才打開');
      if (opened === 2 && written === 1) { await waiting(); await phone.tap(back); }
      else await phone.see('.bank-copy-open');
    }
    assert.match(await phone.txt('.bank-copy-status'), /已複製.*再按一次/);
    await phone.run('navigator.clipboard.writeText = async () => { throw Error("blocked"); }');
    await phone.tap('.bank-kind:first-child');
    assert.equal(await phone.txt('.bank-copy-status'), '', '換一種後要重新複製');
    await phone.run('window.__copyWorks = false');
    await phone.tap('.bank-copy-open');
    await phone.see('.bank-copy-hand');
    assert.match(await phone.run('document.querySelector(".bank-copy-hand").value'), /照抄成刷題題庫 JSON/);
    assert.equal((await phone.run('window.__opened')).length, 2, '沒複製成功不能離開');
    // 剪貼簿讀不到時，改用手動貼上框（會自動出現）
    await phone.tap('.import-have-reply');
    await phone.tap('.bank-paste-submit');
    await phone.see('.bank-error');
    assert.match(await phone.txt('.bank-error'), /讀不到剪貼簿/);
    await phone.see('#bank-paste');
    await phone.tap('.bank-paste-secondary');
    await phone.see('.bank-error');
    assert.match(await phone.txt('.bank-error'), /請先把 AI/);
    // 貼回自己剛複製的內容，不能變成題庫
    const banksBefore = await phone.stored('echo:banks');
    for (const own of [copied, copied.slice(0, copied.indexOf('====='))]) {
      await phone.tap('#bank-paste');
      await phone.run('document.querySelector("#bank-paste").select()');
      await phone.send('Input.insertText', { text: own });
      await phone.tap('.bank-paste-secondary');
      await until(async () => /你複製的是剛才的指令/.test(await phone.txt('.bank-error')), '提醒先複製 AI 的回覆');
      assert.deepEqual(await phone.stored('echo:banks'), banksBefore);
    }
    // 檔案裡沒有現成題目：一下就能改成 AI 出題
    await phone.tap('#bank-paste');
    await phone.run('document.querySelector("#bank-paste").select()');
    await phone.send('Input.insertText', { text: JSON.stringify({ bankId: 'smoke-empty', displayName: '空的', name: '空的', more: false, skipped: [], questions: [] }) });
    await phone.tap('.bank-paste-secondary');
    await until(async () => /沒有現成的題目/.test(await phone.txt('.bank-error')), '說明檔案裡沒有題目');
    await phone.tap('.import-make');
    await phone.see('[data-testid="import-send"]');
    assert.equal(await phone.run('document.querySelector(".bank-kind:last-child").ariaPressed'), 'true', '改成 AI 出題');
    await phone.tap('.import-have-reply');
    await phone.tap('.import-by-hand');
    // Gemini 分兩段回覆:第一段留在原地提醒「繼續」,第二段接上去;題目相同、選項不同的題都要留著
    const reply = async (text) => {
      await phone.tap('#bank-paste');
      await phone.run('document.querySelector("#bank-paste").select()');
      await phone.send('Input.insertText', { text });
      await phone.tap('.bank-paste-secondary');
    };
    const same = (id, options, extra = {}) => ({ id, question: '下列何者正確？', options, answer: 0, ...extra });
    const part = (questions, more) => '\x60\x60\x60json\n' + JSON.stringify({ bankId: 'smoke-parts', displayName: '分段題庫', name: '分段題庫', more, skipped: more ? ['第9題:需看圖'] : [], questions }, null, 2) + '\n\x60\x60\x60';
    await reply(part([same('q1', ['甲', '乙']), same('q2', ['丙', '丁']), same('q3', ['戊', '己'], { answer: null })], true));
    await until(async () => /現在有 2 題.*略過 1 題.*第9題.*繼續/s.test(await phone.txt('.bank-arrived')), '提醒還有題目與略過的題');
    assert.match(await phone.txt('.bank-arrived'), /第 3 題「下列何者正確？」沒有匯入/);
    assert.match(await phone.txt('[data-tour="bank"]'), /分段題庫/, '存好就先切過去');
    await phone.shot('import-more');
    const waitingReply = await phone.run(`localStorage.getItem('echo:import-pending')`);
    // 去 Gemini 拿下一段時網頁被關掉：回來直接停在匯入回覆
    await phone.visit();
    await waiting();
    assert.match(await phone.txt('.import-body'), /繼續/);
    await phone.tap('.import-by-hand');
    await reply(part([same('q3', ['庚', '辛'])], false));
    await until(async () => /全部匯入成功.*現在有 3 題.*抽查答案/s.test(await phone.txt('.bank-arrived')), '最後一段匯入完成');
    await phone.tap('.import-finish');
    await phone.visit();
    assert.equal(await phone.visible('.import-sheet'), false, '匯入完就不再自動打開');
    // 自動停在匯入回覆、還沒碰畫面就按 Esc：瀏覽器會直接關掉，之後仍要能再打開
    await phone.run(`localStorage.setItem('echo:import-pending', ${JSON.stringify(waitingReply)})`);
    await phone.visit();
    await waiting();
    await phone.key('Escape', 27);
    await until(async () => !(await phone.visible('.import-sheet')), 'Esc 關掉匯入');
    await openImport();
    await phone.tap('.import-have-reply');
    await phone.tap('.import-by-hand');
    for (let i = 0; i < 4 && await phone.visible('.import-sheet'); i++) await phone.key('Escape', 27);
    await until(async () => !(await phone.visible('.import-sheet')), '連按 Esc 關掉匯入');
    await openImport();
    await phone.tap(back);
    assert.match(await phone.txt('[data-tour="bank"]'), /分段題庫/);
    const parts = (await phone.stored('echo:banks')).filter(entry => entry.bankId === 'smoke-parts');
    assert.deepEqual([parts.length, parts[0].questions.length, 'more' in parts[0]], [1, 3, false]);
    await phone.tap('[data-tour="bank"]');
    await phone.tap('.bank-row:last-child .bank-delete');
    await phone.tap('.bank-row:last-child .bank-delete');
    await until(async () => !(await phone.stored('echo:banks')).some(entry => entry.bankId === 'smoke-parts'), '刪掉分段題庫');
    // 超過兩小時的「等回覆」不再打開
    await phone.run(`localStorage.setItem('echo:import-pending', JSON.stringify({ kind: 'copy', ai: 'Gemini', next: false, at: Date.now() - 3 * 3600 * 1000 }))`);
    await phone.visit();
    assert.equal(await phone.visible('.import-sheet'), false, '過期就不打擾');
    await openImport();
    await phone.tap('.import-have-reply');
    await phone.tap('.import-by-hand');
    await phone.tap('#bank-paste');
    await phone.run('document.querySelector("#bank-paste").select()');
    const pasted = '\x60\x60\x60json\n// 原創 smoke 題庫\n' + JSON.stringify(bank) + '\n\x60\x60\x60';
    await phone.send('Input.insertText', { text: pasted });
    await phone.tap('.bank-paste-secondary');
    await until(async () => /全部匯入成功/.test(await phone.txt('.bank-arrived')), '匯入完成');
    await phone.tap('.import-finish');
    assert.ok((await phone.txt('[data-tour="bank"]'))?.includes(bank.displayName), '匯入後切至新題庫');
    assert.ok((await phone.stored('echo:banks')).some((entry) => entry.bankId === bank.bankId));
    assert.match(await phone.txt(start), /隨機 1 題/);
    await phone.tap(start);
    await answer(phone, new Map([[bank.questions[0].question, 1]]));
    await phone.see(stats);
    assert.equal((await phone.stored(`echo:${bank.bankId}:records`))[0].total, 1);
    assert.deepEqual(await phone.stored(`echo:${sampleId}:records`), original);
    assert.equal(await phone.visible('[data-testid="result-mistakes"]'), false);
    await phone.tap(menu);
    await phone.visit();
    assert.match(await phone.txt('[data-tour="bank"]'), /Smoke 小題庫/);

    await phone.tap('[data-tour="bank"]');
    await phone.tap('.bank-list .bank-check');
    await phone.tap('.bank-list .bank-row:last-child .bank-check');
    await phone.tap('.bank-picked-cta');
    assert.match(await phone.txt('[data-testid="menu-mistakes"]'), /1 題待複習/);
    await phone.tap('[data-testid="menu-mistakes"]');
    await phone.see(question);
    assert.equal(await phone.txt(question), missed);
    await phone.tap(exit);
    await phone.tap('[data-tour="bank"]');
    await phone.tap('.bank-list .bank-row:last-child .bank-row-main');
  });

  await step(phone, 'themes-keyboard-and-ai-no-key', async () => {
    await phone.tap('.menu-topbar button:last-child');
    await phone.see('.settings-panel');
    const original = await phone.txt(selectedTheme);
    const themes = await phone.run('[...document.querySelectorAll("button[aria-label$=主題]")].map(el => el.getAttribute("aria-label"))');
    assert.equal(themes.length, 3);
    for (const theme of themes) {
      await phone.tap(`[aria-label="${theme}"]`);
      assert.equal(await phone.run(`document.querySelector('${selectedTheme}').getAttribute('aria-label')`), theme);
    }

    await phone.tap('.settings-guide-row');
    await phone.see('.guide-sheet');
    for (let i = 0; i < 8; i++) {
      await phone.key('Tab', 9);
      assert.equal(await phone.run('document.activeElement === document.body || Boolean(document.activeElement.closest(".guide-overlay"))'), true);
    }
    await phone.key('Escape', 27);
    await phone.see('.settings-panel');
    assert.equal(await phone.visible('.guide-sheet'), false);
    await phone.key('Escape', 27);
    await phone.see(start);
    assert.equal(await phone.visible('.settings-panel'), false);

    await phone.tap('.menu-topbar button:last-child');
    assert.equal(await phone.txt(selectedTheme), original);
    await phone.key('Escape', 27);
    await phone.tap('.menu-ai-row:last-child');
    await phone.see('[data-testid="ai-generate"]');
    await phone.tap('[data-testid="ai-generate"]');
    await phone.see('.visual-ai-error');
    assert.match(await phone.txt('.visual-ai-error'), /API Key/);
    await phone.key('Escape', 27);

    await phone.tap('[aria-label="戰績"]');
    await phone.tap('#stats-tab-matrix');
    await phone.key('ArrowRight', 39);
    assert.equal(await phone.run('document.activeElement.id'), 'stats-tab-records');
    await phone.see('#stats-panel-records');
    await phone.key('Escape', 27);
    await phone.tap('[aria-label^="連續登入"]');
    await phone.tap('[aria-label="關閉連續登入"]');
    await phone.see(start);
  });

  await step(phone, 'large-text', async () => {
    await phone.run('document.documentElement.style.fontSize = "200%"');
    await layout(phone, '.menu-shell');
    await phone.tap('.menu-topbar button:last-child');
    await layout(phone, '.settings-panel');
    await phone.shot('large-text-settings');
    await phone.key('Escape', 27);
    await phone.tap('[data-tour="bank"]');
    await layout(phone, '.bank-sheet');
    await phone.tap('[data-testid="bank-import"]');
    await layout(phone, '.import-sheet');
    await phone.key('Escape', 27);
    await phone.tap(start);
    await layout(phone, '.quiz-shell');
    await answer(phone, new Map([[bank.questions[0].question, 1]]));
    await layout(phone, '.result-shell');
    await phone.tap(menu);
    await phone.run('document.documentElement.style.removeProperty("font-size")');
  });
}

async function checkReliability(phone) {
  const original = await phone.run('Object.fromEntries(Object.entries(localStorage))');
  const testBank = {
    ...bank,
    bankId: 'smoke-reliability',
    displayName: '可靠性測試題庫',
    questions: [bank.questions[0], { id: 'tiny-2', question: '2 + 2 = ?', options: ['3', '4'], answer: 1 }],
  };
  const rejectWrites = (condition) => phone.run(`(() => {
    const setItem = Storage.prototype.setItem;
    window.undoEchoQuota = () => { Storage.prototype.setItem = setItem; };
    Storage.prototype.setItem = function (key, value) {
      if (this === localStorage && (${condition})) throw new DOMException('Mock full', 'QuotaExceededError');
      return setItem.call(this, key, value);
    };
  })()`);
  const undoQuota = () => phone.run('window.undoEchoQuota?.()');
  const openGenerator = () => phone.tap('.menu-ai-row:last-child');
  const aiPreview = '[data-testid="ai-save"]';
  const bankButton = '[data-tour="bank"]';

  const visitWithConfirmation = async () => {
    let loaded = false;
    await Promise.all([
      phone.visit().then(() => { loaded = true; }),
      (async () => {
        await until(() => phone.hasDialog() || loaded, '重開或瀏覽器離開確認');
        if (phone.hasDialog()) await phone.send('Page.handleJavaScriptDialog', { accept: true });
      })(),
    ]);
  };
  const upload = (files) => phone.run(`(() => {
    const input = document.querySelector('input[type=file]');
    const transfer = new DataTransfer();
    for (const [name, text] of ${JSON.stringify(files)}) {
      transfer.items.add(new File([text], name, { type: 'application/json' }));
    }
    input.files = transfer.files;
    input.dispatchEvent(new Event('change', { bubbles: true }));
  })()`);

  try {
    await step(phone, 'reliability-ai-preview-and-retry', async () => {
      await phone.run(`localStorage.setItem('echo:settings', JSON.stringify({ apiKey: 'mock-only' }))`);
      await phone.visit();
      // 假回應只在本機 smoke 頁生效，AI 請求不會送出。
      await phone.run(`(() => {
        const fetchLocal = window.fetch.bind(window);
        window.echoAiCalls = 0;
        window.fetch = (input, init) => {
          const request = new URL(input, location.href);
          if (request.hostname === 'generativelanguage.googleapis.com') {
            window.echoAiCalls++;
            return Promise.resolve(Response.json({
              candidates: [{ content: { parts: [{ text: JSON.stringify(${JSON.stringify(testBank)}) }] } }],
            }));
          }
          if (request.origin !== location.origin) throw Error('Unexpected external request');
          return fetchLocal(input, init);
        };
      })()`);
      await rejectWrites(`key === 'echo:banks'`);
      await openGenerator();
      await phone.tap('#ai-topic');
      await phone.send('Input.insertText', { text: '可靠性測試用的公開假筆記' });
      await phone.tap('[data-testid="ai-generate"]');
      await phone.see(aiPreview);
      assert.equal(await phone.txt('#ai-generate-title'), '預覽題目');
      assert.match(await phone.txt('.visual-ai-error'), /儲存失敗/);
      assert.match(await phone.txt(aiPreview), /重試儲存/);
      await undoQuota();
      await phone.tap(aiPreview);
      assert.match(await phone.txt(aiPreview), /^回首頁$/);
      assert.match(await phone.txt('.visual-ai-preview-intro'), /已儲存/);
      assert.equal(await phone.run('window.echoAiCalls'), 1);
      const active = await phone.run('localStorage.getItem("echo:activeBank")');
      assert.ok((await phone.stored('echo:banks')).some(entry => entry.bankId === active && entry.questions.length === 2));
      await phone.tap(aiPreview);
      await phone.visit();
      assert.match(await phone.txt(bankButton), /AI 生成題庫/);
    });

    await step(phone, 'reliability-corrupt-storage-and-file', async () => {
      await phone.run(`localStorage.setItem('echo:banks', '{}'); localStorage.setItem('echo:streak', 'null')`);
      await phone.visit();
      assert.match(await phone.txt(bankButton), /範例/);
      assert.match(await phone.txt('[data-testid="storage-notice"]'), /無法讀取/);
      await phone.tap(bankButton);
      await phone.tap('[data-testid="bank-import"]');
      await upload([['broken-smoke.json', '{"questions": [}']]);
      await phone.see('.bank-error');
      assert.match(await phone.txt('.bank-error'), /JSON 格式錯誤/);
      assert.deepEqual(await phone.stored('echo:banks'), {});
      assert.equal(await phone.run('localStorage.getItem("echo:streak")'), 'null');

      await phone.key('Escape', 27);
      await phone.run(`localStorage.setItem('echo:banks', JSON.stringify([null, ${JSON.stringify(testBank)}]));
        localStorage.setItem('echo:activeBank', ${JSON.stringify(testBank.bankId)});
        localStorage.setItem('echo:streak', ${JSON.stringify(original['echo:streak'])});
        localStorage.setItem('echo:${testBank.bankId}:mistakes', 'null');`);
      await phone.visit();
      assert.match(await phone.txt(bankButton), /可靠性測試題庫/);
    });

    await step(phone, 'reliability-batch-import-quota', async () => {
      const before = await phone.stored('echo:banks');
      await rejectWrites(`key === 'echo:banks' && JSON.parse(value).some(entry => entry?.bankId === 'quota-second')`);
      try {
        await phone.tap(bankButton);
        await phone.tap('[data-testid="bank-import"]');
        await upload(['quota-first', 'quota-second'].map(id => [`${id}.json`, JSON.stringify({ ...testBank, bankId: id })]));
        await phone.see('.bank-error');
        assert.match(await phone.txt('.bank-error'), /儲存失敗/);
        assert.deepEqual(await phone.stored('echo:banks'), before);
        await phone.key('Escape', 27);
      } finally {
        await undoQuota();
      }
    });

    await step(phone, 'reliability-quota-during-quiz-and-settings', async () => {
      await phone.run(`localStorage.removeItem('echo:quiz_tip_seen')`);
      await rejectWrites('true');
      try {
        await phone.tap('.menu-topbar button:last-child');
        await phone.tap('.settings-save');
        await phone.see('.settings-panel [role=alert]');
        assert.match(await phone.txt('.settings-panel [role=alert]'), /儲存失敗/);
        await phone.key('Escape', 27);
        await phone.tap(start);
        await phone.see('[data-testid="quiz-first-tip"]');
        await phone.see('[data-testid="storage-notice"]');
        await phone.tap(option(1));
        await phone.tap(next);
        await phone.tap(option(1));
        await phone.tap(next);
        await phone.see(stats);
        assert.match(await phone.txt('[data-testid="storage-notice"]'), /儲存失敗/);
        assert.equal(await phone.stored(`echo:${testBank.bankId}:records`), null);
        assert.doesNotMatch(await phone.txt('.result-shell'), /超越了上次的自己|第一個紀錄/);
        await phone.tap(menu);
      } finally {
        await undoQuota();
      }
    });

    await step(phone, 'reliability-single-score-and-unfinished-round', async () => {
      const key = `echo:${testBank.bankId}`;
      const questionIds = new Map(testBank.questions.map(q => [q.question, q.id]));
      await phone.tap(start);
      await phone.enabled(option(1));
      const id = questionIds.get(await phone.txt(question));
      await phone.run(`(() => { const button = document.querySelector('${option(1)}'); button.click(); button.click(); })()`);
      await phone.see(next);
      assert.equal((await phone.stored(`${key}:stats`))[id].correct, 1);
      assert.equal(await phone.run('window.dispatchEvent(new Event("beforeunload", { cancelable: true }))'), false);
      assert.equal(await phone.stored(`${key}:records`), null);
      // 在進行中的局重新載入，接住瀏覽器可能顯示的原生對話框。
      await visitWithConfirmation();
      assert.equal((await phone.stored(`${key}:stats`))[id].correct, 1);
      assert.equal(await phone.stored(`${key}:records`), null);
      assert.equal(await phone.run('window.dispatchEvent(new Event("beforeunload", { cancelable: true }))'), true);

      await phone.tap('.menu-mode-tile:last-child');
      await phone.tap(option(0));
      await phone.see(next);
      await phone.run(`(() => { const button = document.querySelector('${next}'); button.click(); button.click(); })()`);
      await phone.see(stats);
      await pause(1100);
      const records = await phone.stored(`${key}:records`);
      assert.equal(records.length, 1);
      assert.deepEqual([records[0].mode, records[0].score, records[0].total], ['sudden_death', 0, 1]);
      await phone.tap(menu);

      await phone.tap('.menu-mode-tile:nth-child(2)');
      await pause(1100);
      for (const q of testBank.questions) {
        await phone.enabled(option(q.answer));
        assert.equal(await phone.txt(question), q.question);
        await phone.tap(option(q.answer));
      }
      await phone.see(stats);
      const speed = (await phone.stored(`${key}:records`))[0];
      assert.deepEqual([speed.mode, speed.score, speed.points], ['speed', 2, 210]);
      assert.ok(speed.time >= 1);
      await phone.tap(menu);
    });

    await step(phone, 'reliability-sound', async () => {
      // 假的聲音裝置：每一聲記一筆，內容是用了幾個音
      const fakeAudio = () => phone.run(`(() => {
        window.sounds = [];
        const param = () => ({ value: 0, setValueAtTime() {}, setTargetAtTime() {}, exponentialRampToValueAtTime() {} });
        window.AudioContext = class {
          state = 'suspended'; currentTime = 0; destination = 'speaker';
          async resume() { this.state = 'running'; }
          async suspend() { this.state = 'suspended'; }
          createGain() { return { gain: param(), disconnect() {}, connect(to) { if (to === 'speaker') window.sounds.push(0); } }; }
          createOscillator() { return { frequency: param(), connect() {}, stop() {}, start() { window.sounds[window.sounds.length - 1]++; } }; }
        };
      })()`);
      const heard = async (expected, when) => {
        await until(async () => (await phone.run('window.sounds.length')) >= expected.length, when);
        await pause(150);
        assert.deepEqual(await phone.run('window.sounds'), expected, when);
        await phone.run('window.sounds = []');
      };
      const speaker = '.quiz-sound';
      const pressed = () => phone.run(`document.querySelector('${speaker}').getAttribute('aria-pressed')`);
      const five = { ...testBank, bankId: 'smoke-sound', displayName: '音效題庫',
        questions: Array.from({ length: 5 }, (_, i) => ({ id: `s${i}`, question: `${i} + 1 = ?`, options: ['0', `${i + 1}`], answer: 1 })) };
      await phone.run(`localStorage.setItem('echo:banks', JSON.stringify([${JSON.stringify(five)}]));
        localStorage.setItem('echo:activeBank', 'smoke-sound'); localStorage.setItem('echo:settings', '{"sfxEnabled":true}')`);
      await phone.visit();
      await fakeAudio();
      await phone.tap(start);
      assert.equal(await pressed(), 'false', '音效預設關');
      await phone.tap(option(1));
      await phone.see(next);
      await heard([], '關著時不出聲');
      // 存不進去也要立刻生效
      await rejectWrites(`key === 'echo:settings'`);
      await phone.tap(speaker);
      await heard([2], '打開時先聽一聲');
      await phone.tap(speaker);
      assert.equal(await pressed(), 'false');
      await phone.tap(next);
      await phone.tap(option(1));
      await phone.see(next);
      await heard([], '存不進去時靜音也有效');
      await undoQuota();
      await phone.tap(speaker);
      await heard([2], '再打開');
      for (const notes of [2, 2]) {
        await phone.tap(next);
        await phone.tap(option(1));
        await phone.see(next);
        await heard([notes], '答對');
      }
      await phone.tap(next);
      await phone.tap(option(1));
      await phone.see(next);
      await heard([4], '5 連擊');
      await phone.tap(next);
      await phone.see(stats);
      await heard([5], '全對');
      await phone.tap(menu);

      await phone.visit();
      await fakeAudio();
      await phone.tap('.menu-mode-tile:last-child');
      assert.equal(await pressed(), 'true', '重開後記得音效');
      await phone.tap(option(0));
      await phone.see(stats);
      await heard([1], '猝死只有答錯一聲');
      await phone.tap(menu);
      await phone.tap('.menu-mode-tile:nth-child(2)');
      for (let i = 0; i < 5; i++) {
        await phone.enabled(option(1));
        await until(async () => (await phone.txt(question)) === `${i} + 1 = ?`, '限時換題');
        await phone.tap(option(1));
      }
      await phone.see(stats);
      await heard([2, 2, 2, 2, 4, 5], '限時自動結束');
      await phone.tap(menu);

      // 設定：試聽後取消不會留下
      await phone.tap('.menu-topbar button:last-child');
      const toggle = '.settings-switch[aria-label="音效"]';
      await phone.tap(toggle);
      await phone.key('Escape', 27);
      assert.equal((await phone.stored('echo:settings')).soundOn, true);

      // 沒有聲音裝置、或裝置壞掉，照樣能玩
      for (const broken of ['undefined', 'class { constructor() { throw Error("no audio"); } }']) {
        await phone.visit();
        await phone.run(`window.AudioContext = ${broken}`);
        await phone.tap('.menu-mode-tile:last-child');
        await phone.tap(option(1));
        await phone.tap(next);
        await phone.see(option(0));
        await phone.tap(option(0));
        await phone.see(stats);
        await phone.tap(menu);
      }

      await phone.run('document.documentElement.style.fontSize = "200%"');
      await phone.send('Emulation.setDeviceMetricsOverride', { width: 320, height: 640, deviceScaleFactor: 1, mobile: true });
      await phone.tap(start);
      await layout(phone, '.quiz-shell');
      await phone.shot('sound-320-large');
      await phone.run('document.documentElement.style.removeProperty("font-size")');
      await phone.shot('sound-320');
      await phone.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
      await phone.shot('sound-390');
      const [buttonBox, exitBox] = await phone.run(`['${speaker}', '${exit}'].map(s => { const r = document.querySelector(s).getBoundingClientRect(); return [r.top, r.bottom, r.width]; })`);
      assert.ok(buttonBox[2] >= 44 && buttonBox[0] >= exitBox[1] - 6, '喇叭要好按，也不能蓋到離開');
      await phone.tap(exit);
    });
  } finally {
    await undoQuota();
    await phone.run(`localStorage.clear(); for (const [key, value] of Object.entries(${JSON.stringify(original)})) localStorage.setItem(key, value)`);
    await visitWithConfirmation();
  }
}

async function checkPwa(phone, deployment) {
  const release = 'document.querySelector("meta[name=echo-smoke-release]")?.content';
  await step(phone, 'pwa-offline-and-update', async () => {
    assert.equal(await phone.run('document.querySelector("link[rel=manifest]").getAttribute("href")'), '/manifest.webmanifest');
    const manifest = await (await fetch(`${deployment.url}/manifest.webmanifest`)).json();
    assert.equal(manifest.display, 'standalone');
    assert.equal(manifest.start_url, '/');
    assert.deepEqual(manifest.icons.map(({ sizes }) => sizes), ['192x192', '512x512']);
    await until(() => phone.run('Boolean(navigator.serviceWorker.controller)'), 'service worker 接手');
    deployment.state.unavailable = true;
    await phone.visit();
    assert.match(await phone.txt('[data-tour="bank"]'), /Smoke 小題庫/);
    await phone.tap(start);
    await phone.see(question);
    assert.equal(await phone.txt(question), '1 + 1 = ?');

    deployment.state.unavailable = false;
    deployment.state.nextRelease = true;
    await phone.run('(async () => (await navigator.serviceWorker.getRegistration()).update())()');
    await until(() => phone.run('(async () => Boolean((await navigator.serviceWorker.getRegistration()).waiting))()'), '新版本等待啟用');
    assert.equal(await phone.visible('.pwa-update'), false, '答題中不應顯示更新提示');
    await phone.tap(exit);

    // 舊 worker 仍在控制時，線上開啟也要拿到新頁面及新版入口。
    await phone.visit();
    assert.equal(await phone.run(release), 'next');
    assert.equal(await phone.run('document.querySelector("script[type=module]").getAttribute("src")'), deployment.nextPath);
    assert.equal(await phone.run('(async () => Boolean((await navigator.serviceWorker.getRegistration()).waiting))()'), true);
    await phone.run('window.echoSmokeBeforeReload = true');
    await phone.tap('.pwa-update button');
    await until(() => phone.run(`${release} === "next" && !window.echoSmokeBeforeReload`).catch(() => false), '更新後重新載入新版本');
    await phone.see('.menu-shell');
    assert.match(await phone.txt('[data-tour="bank"]'), /Smoke 小題庫/);
    const caches = await phone.run('caches.keys()');
    assert.equal(caches.filter((name) => name.startsWith('echo-shell-')).length, 1);

    deployment.state.unavailable = true;
    await phone.visit();
    assert.equal(await phone.run(release), 'next');
    await phone.tap('[data-tour="bank"]');
    await phone.tap('.bank-list .bank-row-main');
    await phone.tap(start);
    await phone.see(option(0));
  });
}

let deployment;
let phone;
let fatalError;
let url;
try {
  deployment = buildDir ? await serveBuild(buildDir) : undefined;
  url = deployment?.url ?? remoteUrl;
  const response = await fetch(`${url}/banks/echo_sample.json`);
  assert.ok(response.ok, `範例題庫下載失敗（${response.status}）`);
  const sample = await response.json();
  const answers = new Map(sample.questions.filter((entry) => entry.type !== 'essay').map((entry) => [entry.question, entry.answer]));
  phone = await openPhone(url);
  await play(phone, answers);
  if (deployment) {
    await checkReliability(phone);
    await checkPwa(phone, deployment);
  }
  assert.deepEqual(phone.errors, [], '瀏覽器發生未處理的錯誤');
} catch (error) {
  fatalError = error.stack;
  console.error(fatalError);
} finally {
  await phone?.close();
  deployment?.server.close();
}

await writeFile(join(out, 'result.json'), JSON.stringify({ day, url, status: fatalError ? 'FAIL' : 'PASS', fatalError, steps: results }, null, 2));
if (process.env.GITHUB_STEP_SUMMARY) {
  const lines = results.map(({ status, name }) => `- ${status} ${name}`);
  await writeFile(process.env.GITHUB_STEP_SUMMARY, [`## Echo smoke ${fatalError ? 'FAIL' : 'PASS'}`, '', ...lines].join('\n') + '\n', { flag: 'a' });
}
if (fatalError) process.exitCode = 1;
