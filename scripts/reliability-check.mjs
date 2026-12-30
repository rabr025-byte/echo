// 無瀏覽器的回歸檢查，僅使用假儲存與假 AI 回應。
import assert from 'node:assert/strict';
import { test, beforeEach } from 'node:test';
import { build } from 'esbuild';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const { outputFiles } = await build({
  stdin: {
    contents: ['bankStore', 'composeBank', 'joinImport', 'validateBank', 'parseBankJson', 'storage', 'streak', 'daily', 'ghost', 'settings', 'ai/index', 'ai/parseReply']
      .map(path => `export * from './src/lib/${path}';`).join('\n'),
    resolveDir: process.cwd(),
  },
  bundle: true, write: false, platform: 'node', format: 'esm',
});
const scratch = await mkdtemp(join(tmpdir(), 'echo-reliability-'));
const bundled = join(scratch, 'bundle.mjs');
const echo = await (async () => {
  try {
    await writeFile(bundled, outputFiles[0].contents);
    return await import(pathToFileURL(bundled).href);
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
})();
const bank = {
  bankId: 'demo', displayName: '測試題庫', name: '測試題庫',
  questions: [{ id: 'q', question: '1 + 1 = ?', options: ['1', '2'], answer: 1 }],
};

let data;
let blocked;
let messages;
beforeEach(() => {
  data = {};
  blocked = () => false;
  messages = [];
  globalThis.window = { dispatchEvent: event => messages.push(event.detail) };
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem: key => Object.hasOwn(data, key) ? data[key] : null,
      setItem: (key, value) => {
        if (blocked(key, value)) throw new DOMException('Storage full', 'QuotaExceededError');
        data[key] = value;
        Object.defineProperty(localStorage, key, { configurable: true, enumerable: true, value });
      },
      removeItem: key => { delete data[key]; delete localStorage[key]; },
    },
  });
});

test('壞題庫清單可回退，且匯入不覆蓋原值', () => {
  localStorage.setItem('echo:banks', '{}');
  assert.deepEqual(echo.loadBanks(), []);
  assert.throws(() => echo.saveBank(bank), /無法讀取/);
  assert.equal(data['echo:banks'], '{}');
});

test('清單中一份題庫損壞時仍讀得到其他題庫', () => {
  const broken = { bankId: 'broken', questions: null };
  localStorage.setItem('echo:banks', JSON.stringify([broken, bank]));
  assert.deepEqual(echo.loadBanks(), [bank]);
  echo.saveBank({ ...bank, bankId: 'extra' });
  assert.deepEqual(JSON.parse(data['echo:banks'])[0], broken);
});

test('整批匯入容量不足時保留原清單', () => {
  echo.saveBank(bank);
  const before = data['echo:banks'];
  blocked = (key, value) => key === 'echo:banks' && JSON.parse(value).length > 2;
  assert.throws(() => echo.saveBanks([{ ...bank, bankId: 'second' }, { ...bank, bankId: 'third' }]), /儲存失敗/);
  assert.equal(data['echo:banks'], before);
});

test('壞匯入被攔下，舊格式缺 name 仍可合併', () => {
  const { name, ...legacy } = bank;
  assert.ok(echo.validateBank(legacy).ok);
  assert.equal(echo.mergeBanks([legacy, legacy]).name, bank.displayName);
  for (const change of [{ options: ['1', {}] }, { explanation: {} }, { answer: 0.5 }]) {
    assert.equal(echo.validateBank({ ...bank, questions: [{ ...bank.questions[0], ...change }] }).ok, false);
  }
});

test('合法的多行 JSON 保留數值選項與既有容錯格式', () => {
  const numeric = { ...bank, questions: [{ ...bank.questions[0], options: [1, 2] }] };
  assert.deepEqual(echo.parseBankJson(JSON.stringify(numeric, null, 2)).data, numeric);
  const wrapped = '\x60\x60\x60json\n// 測試\n' + JSON.stringify(numeric) + '\n\x60\x60\x60';
  assert.deepEqual(echo.parseBankJson(wrapped).data, numeric);
});

test('壞的登入、每日、錯題與幽靈存檔可讀取備援，原值保留', () => {
  for (const key of ['echo:streak', 'echo:demo:mistakes', 'echo:demo:records', 'echo:demo:stats'])
    localStorage.setItem(key, 'null');
  const daily = echo.loadDaily();
  localStorage.setItem('echo:daily', JSON.stringify({ ...daily, quests: null }));
  localStorage.setItem('echo:demo:ghost:normal', '{"score":1}');
  const before = { ...data };
  assert.equal(echo.checkInToday().data.current, 0);
  assert.deepEqual(echo.loadDaily(), daily);
  assert.deepEqual(echo.loadMistakes('demo'), []);
  assert.deepEqual(echo.loadRecords('demo'), []);
  assert.deepEqual(echo.loadStats('demo'), {});
  assert.equal(echo.loadGhost('demo', 'normal'), null);
  assert.equal(echo.addMistake('demo', 'q'), false);
  assert.deepEqual(data, before);
});

test('寫入被拒時回報，幽靈與登入不誤報成功', () => {
  blocked = () => true;
  assert.equal(echo.saveStat('demo', 'q', true), false);
  assert.equal(echo.addMistake('demo', 'q'), false);
  assert.equal(echo.addRecord('demo', { mode: 'normal', score: 1 }), false);
  assert.equal(echo.updateDaily('correct'), false);
  assert.equal(echo.saveGhostIfBetter('demo', 'normal', { score: 1, timestamps: [1] }), false);
  assert.equal(echo.checkInToday().isNewDay, false);
  assert.equal(echo.setActiveBankId('demo'), false);
  assert.equal(echo.saveSettings({ theme: 'paper' }), false);
  assert.equal(messages.length, 6);
  assert.deepEqual(data, {});
});

test('特殊題號也能保存統計', () => {
  for (const id of ['constructor', '__proto__']) {
    echo.saveStat('demo:extra', id, true);
    assert.deepEqual(echo.loadStats('demo:extra')[id], { correct: 1, wrong: 0 });
  }
});

test('刪除只清除所選題庫的資料', () => {
  echo.saveBank(bank);
  echo.saveBank({ ...bank, bankId: 'demo:extra' });
  echo.saveStat('demo:extra', 'q', true);
  echo.saveStat('demo', 'q', false);
  echo.deleteBank('demo');
  assert.equal(data['echo:demo:stats'], undefined);
  assert.ok(data['echo:demo:extra:stats']);
});

test('用本機假回應測既有 AI 供應商、驗證與題庫存讀', async (t) => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => ({
    ok: true, json: async () => ({ candidates: [{ content: { parts: [{ text: JSON.stringify(bank) }] } }] }),
  }));
  const response = await echo.getProvider('gemini').generate('測試題目', 'mock-only');
  assert.equal(fetch.mock.callCount(), 1);
  const checked = echo.validateBank(JSON.parse(response));
  assert.ok(checked.ok);
  echo.saveBank(checked.bank);
  echo.setActiveBankId(checked.bank.bankId);
  assert.deepEqual(echo.loadBanks().find(entry => entry.bankId === echo.getActiveBankId()), bank);
});

test('Gemini：回應解析、錯誤訊息與停用備援', async (t) => {
  let replies;
  const fetch = t.mock.method(globalThis, 'fetch', async (_url, init) => {
    const next = replies.shift();
    if (typeof next === 'function') return next(init);
    return new Response(typeof next.body === 'string' ? next.body : JSON.stringify(next.body ?? {}), { status: next.status ?? 200 });
  });
  const ask = (list, key = 'mock-only') => { replies = [].concat(list); return echo.getProvider('gemini').generate('題目', key); };
  const ok = (parts, extra = {}) => ({ body: { candidates: [{ finishReason: 'STOP', content: { parts }, ...extra }] } });
  const invalid = reason => ({ status: 400, body: { error: { status: 'INVALID_ARGUMENT', details: [{ reason }] } } });

  assert.equal(await ask(ok([{ text: '想一想', thought: true }, { text: '前' }, { text: '後' }]), ' mock-only\n'), '前後');
  const [url, init] = fetch.mock.calls[0].arguments;
  assert.match(url, /models\/gemini-3\.6-flash:generateContent$/);
  assert.ok(!url.includes('mock-only'));
  assert.equal(init.headers['x-goog-api-key'], 'mock-only');
  assert.equal(JSON.parse(init.body).generationConfig.thinkingConfig.thinkingLevel, 'low');

  for (const [reply, message] of [
    [ok([{ text: '{"questions":[' }], { finishReason: 'MAX_TOKENS' }), /截斷/],
    [ok([{ text: '半句' }], { finishReason: 'CONTINUATION' }), /截斷/],
    [{ body: { promptFeedback: { blockReason: 'SAFETY' } } }, /沒有完成/],
    [ok([{ text: '半句' }], { finishReason: 'SAFETY' }), /沒有完成/],
    [ok([{ text: ' ' }]), /沒有回傳/],
    [{ body: {} }, /沒有回傳/],
    [{ body: '<html>' }, /讀不懂/],
    [invalid('API_KEY_INVALID'), /Key 無效/],
    [invalid(undefined), /看不懂這次的請求/],
    [{ status: 400, body: '<html>' }, /看不懂這次的請求/],
    [{ status: 401 }, /等一分鐘/],
    [{ status: 403 }, /不能使用 Gemini/],
    [{ status: 429 }, /使用上限/],
    [{ status: 503 }, /很忙/],
    [() => { throw new TypeError('Failed to fetch'); }, /檢查網路/],
  ]) await assert.rejects(ask(reply), message);

  let before = fetch.mock.callCount();
  assert.equal(await ask([{ status: 404 }, ok([{ text: '備援' }])]), '備援');
  assert.equal(fetch.mock.callCount() - before, 2);
  const backup = fetch.mock.calls.at(-1).arguments;
  assert.match(backup[0], /models\/gemini-flash-latest:/);
  assert.equal(JSON.parse(backup[1].body).generationConfig, undefined);
  before = fetch.mock.callCount();
  await assert.rejects(ask([{ status: 404 }, { status: 404 }]), /已停用/);
  assert.equal(fetch.mock.callCount() - before, 2);

  before = fetch.mock.callCount();
  await assert.rejects(ask([], '我的Key'), /Key 無效/);
  await assert.rejects(ask([], '  '), /尚未設定/);
  assert.equal(fetch.mock.callCount(), before);

  assert.deepEqual(echo.parseAiJson('好的：\n```json\n{"a":1}\n```\n完成'), { a: 1 });
  for (const raw of ['抱歉，我無法出題', '', '}{', '{壞掉}']) assert.throws(() => echo.parseAiJson(raw), /格式不對/);

  t.mock.timers.enable({ apis: ['setTimeout'] });
  const waiting = ask(({ signal }) => new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason))));
  t.mock.timers.tick(90_000);
  await assert.rejects(waiting, /太久/);
});

test('AI 分段回覆：兩份題庫 JSON 接在一起（夾說明文字與圍欄）也能讀，且合併成一份', () => {
  const a = { ...bank, bankId: 'demo-part1', questions: [{ id: 'q1', question: '說明有 "引號" 與 { 括號 }', options: ['a', 'b'], answer: 0 }] };
  const b = { ...bank, bankId: 'demo-part2', questions: [{ id: 'q2', question: '第二批', options: ['a', 'b'], answer: 1 }] };
  const raw = '這是第一批：\n```json\n' + JSON.stringify(a, null, 2) + '\n```\n好的，以下接續第二批：\n```json\n' + JSON.stringify(b, null, 2) + '\n```';
  const parsed = echo.parseBankJson(raw);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.data.length, 2);
  const merged = echo.mergeBanks(parsed.data.map(x => echo.validateBank(x).bank));
  assert.deepEqual(merged.questions.map(q => q.id), ['q1', 'q2']);
  assert.equal(echo.validateBank(echo.parseBankJson('{ 不是 JSON }').data).ok, false);
});

test('AI 回覆常見毛病：開頭多一個 {、夾 HTML 註解、程式碼裡沒跳脫的雙引號，也能讀出兩份', () => {
  const raw = `{
{
"bankId": "code-part1",
"displayName": "程式題 Part 1",
"name": "程式題",
"questions": [
{
"id": "q1",
"question": "哪段程式正確？",
"options": [
"data.groupby("Platform")["Sales"].sum()",
"data["Platform"].count()"
],
"answer": 0,
"explanation": "用 groupby("Platform") 再 sum()。"
}
]
}
<!-- 尚有後續 -->
{
"bankId": "code-part2",
"displayName": "程式題 Part 2",
"name": "程式題",
"questions": [
{
"id": "q2",
"question": "第二題",
"options": ["a", "b"],
"answer": 1
}
]
}`;
  const parsed = echo.parseBankJson(raw);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.data.length, 2);
  assert.equal(parsed.data[0].questions[0].options[0], 'data.groupby("Platform")["Sales"].sum()');
  const merged = echo.mergeBanks(parsed.data.map(x => echo.validateBank(x).bank));
  assert.equal(merged.bankId, 'code');
  assert.equal(merged.questions.length, 2);
});

const choice = (id, options, extra = {}) => ({ id, question: '下列何者正確？', options, answer: 0, ...extra });
const batch = (questions, extra = {}) => ({ bankId: 'biology', displayName: '生物', name: '生物', questions, ...extra });
const ids = b => b.questions.map(q => q.id);

test('題目文字相同但選項不同時都保留，完全相同才算重複', () => {
  const merged = echo.mergeBanks([batch([choice('q1', ['甲', '乙'])]), batch([choice('q1', ['丙', '丁']), choice('q2', ['乙', '甲 '])])]);
  assert.deepEqual(ids(merged), ['q1', 'q1-2']);
});
test('貼上同一個 bankId 的下一段會接上去，重貼同一段不會變多', () => {
  const first = batch([choice('q1', ['甲', '乙'])]), next = batch([choice('q2', ['丙', '丁'])]);
  const [joined] = echo.joinImport([next], [first]);
  assert.deepEqual([joined.bankId, ids(joined)], ['biology', ['q1', 'q2']]);
  assert.deepEqual(ids(echo.joinImport([next], [joined])[0]), ['q1', 'q2']);
  assert.deepEqual(echo.joinImport([first, next], []).map(ids), [['q1', 'q2']]);
  const parted = echo.joinImport([batch([choice('q3', ['戊', '己'])], { bankId: 'biology-part3', displayName: '生物 Part 3' })], [joined]);
  assert.deepEqual([parted.length, parted[0].bankId, parted[0].questions.length], [1, 'biology', 3]);
});
test('AI 給另一份教材同一個 bankId 時分開存，不蓋掉舊題庫', () => {
  const old = batch([choice('q1', ['甲', '乙'])]);
  const [other] = echo.joinImport([batch([choice('q1', ['A', 'B'])], { displayName: '歷史' })], [old]);
  assert.notEqual(other.bankId, 'biology');
  assert.equal(other.questions.length, 1);
});
test('上傳改好的題庫檔仍會取代舊版', () => {
  const [file] = echo.joinImport([batch([choice('q9', ['A', 'B'])])], [batch([choice('q1', ['甲', '乙'])])], true);
  assert.deepEqual([file.bankId, ids(file)], ['biology', ['q9']]);
});
test('一題有問題時說明第幾題，其他照樣匯入', () => {
  const { bank: kept, errors } = echo.keepUsable(batch([choice('q1', ['甲', '乙']), choice('q2', ['丙', '丁'], { answer: null }), choice('q1', ['戊', '己'])]));
  assert.deepEqual(ids(kept), ['q1', 'q1-2']);
  assert.equal(errors.length, 1);
  assert.match(errors[0], /^第 2 題「下列何者正確？」沒有匯入:缺少正解/);
  assert.equal(echo.keepUsable({ questions: [choice('q1', ['甲', '乙'])] }).bank, undefined);
});
test('AI 說還有題目和略過的題，讀完就拿掉', () => {
  const raw = batch([choice('q1', ['甲', '乙'])], { more: true, skipped: ['第7題:沒有答案', { id: 9, why: '需看圖' }] });
  assert.deepEqual(echo.readNotes(raw), { more: true, skipped: ['第7題:沒有答案', '9:需看圖'] });
  assert.deepEqual(echo.readNotes({ skipped: '第3題' }).skipped, ['第3題']);
  assert.deepEqual(echo.readNotes(null), { more: false, skipped: [] });
  const clean = echo.dropNotes(raw);
  assert.deepEqual(['more' in clean, 'skipped' in clean, 'more' in raw], [false, false, true]);
});
test('一次貼上好幾段時，壞掉的那段會被數出來', () => {
  const good = n => JSON.stringify(batch([choice(`q${n}`, [`甲${n}`, '乙'])]));
  for (const [text, found] of [[`${good(1)}\n${good(2).slice(0, -20)}`, 1], [`${good(1)}\n${good(2).replace('"answer":0', '"answer":')}\n${good(3)}`, 2]]) {
    const result = echo.parseBankJson(text);
    assert.deepEqual([result.ok, [result.data].flat().length, result.broken], [true, found, 1]);
  }
});
test('說明文字和缺欄位的段落不會讓讀取卡住或悄悄遺失', () => {
  const good = JSON.stringify(batch([choice('q1', ['甲', '乙'])]));
  const late = JSON.stringify({ skipped: [{ id: 3 }, { id: 4 }], ...batch([choice('q2', ['丙', '丁'])]) });
  for (const text of [`這是題庫:\n${late}\n完成。`, `${good}\n每一段的 "bankId" 都相同。`, `先說明 "bankId" 的用法 {範例}\n${good}`]) {
    const result = echo.parseBankJson(text);
    assert.deepEqual([result.ok, [result.data].flat().length, result.broken || 0], [true, 1, 0], text.slice(0, 12));
  }
  const bare = JSON.stringify([choice('q5', ['戊', '己'])]);
  for (const extra of [bare, `{“bankId”:“b”,“questions”:[]}`]) assert.equal(echo.parseBankJson(`${good}\n${extra}`).broken, 1);
  const both = echo.parseBankJson(`${good}\n接著:\n{"displayName":"生物","questions":[${JSON.stringify(choice('q2', ['丙', '丁']))}]}`);
  assert.equal(both.data.length, 2);
  assert.match(echo.keepUsable(both.data[1]).errors.join(), /bankId/);
});
test('小數點不同的題目不是重複，python-v4 不會接到 python-v2', () => {
  const power = ['2.5 的平方', '25 的平方', '25 的平方。'].map((question, i) => ({ ...choice(`q${i}`, ['a', 'b']), question }));
  assert.equal(echo.mergeBanks([batch(power), batch([])]).questions.length, 2);
  const v = (n, id) => batch([choice(id, [id, 'x'])], { bankId: `python-v${n}`, displayName: `Python ${n}` });
  assert.equal(echo.joinImport([v(4, 'q9')], [v(2, 'q1')])[0].bankId, 'python-v4');
});
test('數字題號接起來後仍是可用的題庫，重貼會更新答案但保留題號', () => {
  const first = batch([1, 2].map(n => choice(n, [`甲${n}`, '乙'])));
  const [joined] = echo.joinImport([batch([1, 2].map(n => choice(n, [`丙${n}`, '丁'])))], [echo.keepUsable(first).bank]);
  assert.ok(echo.validateBank(joined).ok);
  assert.equal(joined.questions.length, 4);
  const [fixed] = echo.joinImport([batch([choice('q8', ['甲1', '乙'], { answer: 1 })])], [joined]);
  assert.deepEqual([fixed.questions.length, fixed.questions[0].id, fixed.questions[0].answer], [4, '1', 1]);
});
test('同一個 bankId 的兩份教材，後續各自接回自己那份', () => {
  const history = extra => batch([choice('q1', ['A', 'B'])], { displayName: '歷史', ...extra });
  const biology = batch([choice('q1', ['甲', '乙'])]);
  const saved = [biology, echo.joinImport([history()], [biology])[0]];
  assert.equal(echo.joinImport([history()], saved)[0].bankId, saved[1].bankId);
  const [next] = echo.joinImport([history({ questions: [choice('q2', ['C', 'D'])] })], saved);
  assert.deepEqual([next.bankId, next.questions.length], [saved[1].bankId, 2]);
});
test('題庫名稱裡的「連續」不會被當成分段標記', () => {
  const names = ['連續函數', '微積分 續', '生物 Part 2'].map(displayName => echo.mergeBanks([batch([choice('q1', ['1', '2'])], { displayName }), batch([])]).displayName);
  assert.deepEqual(names, ['連續函數', '微積分', '生物']);
});
test('多題庫一起練時，戰績圖鑑回到每題的來源題庫查進度，且只讀不寫', () => {
  const make = (bankId, count) => ({ bankId, displayName: bankId, name: bankId,
    questions: Array.from({ length: count }, (_, i) => choice(`q${i}`, ['甲', '乙'])) });
  const [a, b] = [make('a', 3), make('b', 2)];
  echo.saveStat('a', 'q0', true);
  echo.saveStat('a', 'q1', false);
  echo.saveStat('b', 'q0', true);
  const before = JSON.stringify(data);
  const right = { correct: 1, wrong: 0 };
  const wrong = { correct: 0, wrong: 1 };
  assert.deepEqual(echo.loadQuestionStats(echo.composeBanks([a, b])), [right, wrong, undefined, right, undefined]);
  assert.deepEqual(echo.loadQuestionStats(a), [right, wrong, undefined]);
  assert.equal(JSON.stringify(data), before);
});
