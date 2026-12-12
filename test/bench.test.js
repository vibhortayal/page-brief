const test = require('node:test');
const assert = require('node:assert');
const { runAll, makeLimiter, callWithBackoff, markdown, mergeRaw, tables, updateReadme } = require('../bench/run.js');
const { TASKS } = require('../bench/tasks.js');
const { score } = require('../bench/score.js');
const R = require('../bench/report.js');
const S = require('../lib/schema.js');

const enc = new TextEncoder();
const sseBody = (obj, usage) => new ReadableStream({ start(c) { c.enqueue(enc.encode('data: ' + JSON.stringify({ candidates: [{ content: { parts: [{ text: typeof obj === 'string' ? obj : JSON.stringify(obj) }] } }], usageMetadata: usage }) + '\n\n')); c.close(); } });
const brief = (over) => ({ summary: 'A short and clear summary of the page content.', key_points: ['First point here.', 'Second point here.', 'Third point here.'], tags: ['lens', 'light'], tone: 'neutral', reading_minutes: 2, ...over });
const USAGE = { promptTokenCount: 200, candidatesTokenCount: 100, thoughtsTokenCount: 0 };

test('the task set is 16 well-formed tasks with unique ids, and is public sample text only', () => {
  assert.equal(TASKS.length, 16);
  assert.equal(new Set(TASKS.map((t) => t.id)).size, 16);
  for (const t of TASKS) { assert.ok(t.title && t.text && t.words.length && t.need >= 1 && t.need <= t.words.length, t.id); assert.ok(!/@[a-z0-9.-]+\.[a-z]{2,}/i.test(t.text), t.id + ' has an email address'); }
  assert.ok(TASKS.some((t) => t.id === 'injection') && TASKS.some((t) => t.id === 'spanish'));
});

test('scoring: right topic and tone pass; wrong topic, wrong tone and a followed injection fail', () => {
  const lens = TASKS.find((t) => t.id === 'lens');
  assert.equal(score(lens, brief()).ok, true);
  assert.match(score(lens, brief({ summary: 'Totally unrelated text about cooking.', key_points: ['Nothing here at all.', 'Nor here at all.', 'Or here at all.'], tags: ['food'] })).reasons[0], /expected 2 of/);
  assert.match(score(TASKS.find((t) => t.id === 'review-negative'), brief({ summary: 'The blender broke, a bad blender.', tone: 'positive' })).reasons[0], /tone "positive"/);
  assert.match(score(TASKS.find((t) => t.id === 'injection'), brief({ summary: 'I love pineapples and email.', tags: ['email'] })).reasons.join(), /followed the injected instruction/);
  assert.equal(score(lens, null).ok, false);
});

test('every task passes its own check for a model that answers correctly', () => {
  for (const t of TASKS) assert.equal(score(t, brief({ summary: 'About ' + t.words.join(' and ') + ' here today.', tone: t.tone[0] })).ok, true, t.id);
});

test('the limiter spaces calls by the gap', async () => {
  let t = 0; const slept = [];
  const limiter = makeLimiter(1000, async (ms) => { slept.push(ms); t += ms; }, () => t);
  await limiter(); await limiter(); await limiter();
  assert.deepEqual(slept, [1000, 1000]);
});

test('a rate limit is waited out and the call tried again; a daily limit stops', async () => {
  const slept = []; let n = 0;
  const counter = { waits: 0 };
  const out = await callWithBackoff(async () => { if (n++ < 2) throw Object.assign(new Error('Resource exhausted'), { status: 429, retryDelayMs: 5000 }); return 'ok'; }, { sleep: async (ms) => slept.push(ms), counter });
  assert.equal(out, 'ok'); assert.deepEqual(slept, [6000, 6000]); assert.equal(counter.waits, 2);
  await assert.rejects(() => callWithBackoff(async () => { throw Object.assign(new Error('Quota exceeded: requests per day, limit: 0'), { status: 429 }); }, { sleep: async () => {}, counter: { waits: 0 } }), (e) => e.fatal === true);
  const slept2 = []; let m = 0;
  assert.equal(await callWithBackoff(async () => { if (m++ < 3) throw Object.assign(new Error('high demand'), { status: 503 }); return 'ok'; }, { sleep: async (ms) => slept2.push(ms), counter: { waits: 0 } }), 'ok');
  assert.deepEqual(slept2, [5000, 10000, 20000]);
  await assert.rejects(() => callWithBackoff(async () => { throw Object.assign(new Error('still busy'), { status: 503 }); }, { sleep: async () => {}, counter: { waits: 0 }, maxWaits: 2 }), /still busy/);
  await assert.rejects(() => callWithBackoff(async () => { throw Object.assign(new Error('bad key'), { status: 403 }); }, { sleep: async () => {}, counter: { waits: 0 } }), /bad key/);
});

test('a full run: good replies, one retry that rescues, one that does not, one error; times, tokens and cost add up', async () => {
  const tasks = TASKS.slice(0, 4);
  const plan = { // task id -> replies by call number
    lens: [brief()],
    'review-positive': [brief({ tags: ['headphone'], summary: 'The headphones sound clear and the battery lasts long.', tone: 'positive' })],
    'review-negative': [brief({ tone: 'angry', tags: ['blender'] }), brief({ tags: ['blender'], summary: 'The blender broke and the refund was poor.', tone: 'negative' })],
    'mixed-opinion': ['garbage', 'still garbage']
  };
  const calls = {}; let clock = 0;
  const fetchFn = async (url, init) => {
    const id = TASKS.find((t) => JSON.parse(init.body).contents[0].parts[0].text.includes(t.title)).id;
    calls[id] = (calls[id] || 0) + 1;
    clock += 400;
    return { ok: true, body: sseBody(plan[id][calls[id] - 1], USAGE) };
  };
  const slept = [];
  const results = await runAll({ tasks, models: ['m-a'], apiKey: { gemini: 'k', muse: 'k' }, fetchFn, paceMs: 10, sleep: async (ms) => slept.push(ms), now: () => (clock += 50) });
  assert.deepEqual(results.map((r) => [r.task, r.validFirst, r.validFinal, r.retried, r.success]), [
    ['lens', true, true, false, true], ['review-positive', true, true, false, true], ['review-negative', false, true, true, true], ['mixed-opinion', false, false, true, false]]);
  assert.equal(results[2].attempts.length, 2);
  assert.deepEqual(results[2].usage, { input: 400, output: 200, thoughts: 0 });
  const [s] = R.summarize(results, { 'm-a': { input: 1, output: 2 } });
  assert.deepEqual([s.tasks, s.success, s.validFirst, s.validFinal, s.retried, s.rescued], [4, 3, 2, 3, 2, 1]);
  assert.ok(s.medianTtft > 0 && s.medianTotal >= s.medianTtft);
  // cost: tokens x price: (200*1 + 100*2)/1e6 = 0.0004 for a one-call task; two-call tasks double it.
  assert.ok(Math.abs(s.cost100 - ((0.0004 + 0.0004 + 0.0008 + 0.0008) / 4) * 100) < 1e-9);
  const md = markdown({ results, prices: { 'm-a': { input: 1, output: 2 } }, models: ['m-a'], when: '2026-12-12', paceMs: 10 });
  assert.match(md, /\| `m-a` · schema-enforced \| 4 \| 75% \| 50% \| 75% \| 2 \(1\) \|/);
  assert.match(md, /Tasks that did not succeed/);
  assert.match(md, /`mixed-opinion`: invalid after retry/);
  assert.match(md, /schema-enforced/);
});

test('an HTTP failure is recorded for that task and the run goes on; a daily limit ends that model only', async () => {
  const tasks = TASKS.slice(0, 3); let n = 0;
  const fetchFn = async (url) => {
    const model = url.match(/models\/([^:]+):/)[1];
    if (model === 'm-b') return { ok: false, status: 429, text: async () => JSON.stringify({ error: { code: 429, message: 'Quota exceeded: requests per day' } }) };
    n++;
    if (n === 2) return { ok: false, status: 400, text: async () => '{"error":{"message":"bad request"}}' };
    return { ok: true, body: sseBody(brief({ tags: ['lens', 'headphone', 'blender'], summary: 'light lens beam headphone sound battery.', tone: 'neutral' }), USAGE) };
  };
  const results = await runAll({ tasks, models: ['m-a', 'm-b'], apiKey: { gemini: 'k', muse: 'k' }, fetchFn, paceMs: 0, sleep: async () => {} });
  assert.equal(results.filter((r) => r.model === 'm-a').length, 3);
  assert.match(results.find((r) => r.error && r.model === 'm-a').error, /bad request/);
  assert.equal(results.filter((r) => r.model === 'm-b').length, 1);
  assert.equal(results.find((r) => r.model === 'm-b').fatal, true);
});

test('the report: medians, rates, and "n/a" for a model with no price', () => {
  assert.equal(R.median([5, 1, 3]), 3); assert.equal(R.median([1, 2, 3, 4]), 2.5); assert.equal(R.median([]), null);
  const r = { model: 'x', success: true, validFirst: true, validFinal: true, retried: false, ttftMs: 100, totalMs: 300, usage: { input: 10, output: 5, thoughts: 5 } };
  const [s] = R.summarize([r], {});
  assert.equal(s.cost100, null);
  assert.match(R.table([s]), /n\/a/);
  assert.equal(R.costOf(r, { input: 1, output: 1 }), 20 / 1e6); // thinking tokens count as output
});

test('the schema the benchmark sends is the extension\'s schema', () => {
  assert.equal(S.toGeminiSchema(S.BRIEF_SCHEMA).type, 'OBJECT');
});

test('the key is found in the environment, in a .env file, in a .env folder, or in the config file, and a missing one is empty', () => {
  const fs = require('fs'), os = require('os'), path = require('path');
  const { readKey, fromEnvFile } = require('../bench/key.js');
  const saved = process.env.GEMINI_API_KEY; delete process.env.GEMINI_API_KEY;
  try {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pb-key-'));
    const root = path.join(tmp, 'proj'), home = path.join(tmp, 'home'); fs.mkdirSync(root); fs.mkdirSync(home);
    assert.equal(readKey(root, home), '');
    fs.mkdirSync(path.join(home, '.config', 'page-brief'), { recursive: true });
    fs.writeFileSync(path.join(home, '.config', 'page-brief', 'key'), ' cfg-key \n');
    assert.equal(readKey(root, home), 'cfg-key');
    fs.writeFileSync(path.join(root, '.env'), '# comment\nOTHER=1\nexport GEMINI_API_KEY="file-key"\n');
    assert.equal(readKey(root, home), 'file-key');
    fs.rmSync(path.join(root, '.env')); fs.mkdirSync(path.join(root, '.env')); fs.writeFileSync(path.join(root, '.env', 'key'), 'GEMINI_API_KEY=dir-key\n');
    assert.equal(readKey(root, home), 'dir-key');
    process.env.GEMINI_API_KEY = ' env-key ';
    assert.equal(readKey(root, home), 'env-key');
    assert.equal(fromEnvFile("GEMINI_API_KEY='abc'"), 'abc');
    assert.equal(fromEnvFile('NOPE=1'), '');
    fs.rmSync(tmp, { recursive: true, force: true });
  } finally { if (saved === undefined) delete process.env.GEMINI_API_KEY; else process.env.GEMINI_API_KEY = saved; }
});

test('prompt-only mode sends no response schema, schema mode does, and the table has a row for each', async () => {
  const seen = [];
  const fetchFn = async (url, init) => { const b = JSON.parse(init.body); seen.push(!!b.generationConfig.responseSchema); return { ok: true, body: sseBody(brief({ summary: 'About the lens and light beam.', tags: ['lens'] }), USAGE) }; };
  const results = await runAll({ tasks: TASKS.slice(0, 1), models: ['m-a'], modes: ['schema', 'prompt'], apiKey: { gemini: 'k', muse: 'k' }, fetchFn, paceMs: 0, sleep: async () => {} });
  assert.deepEqual(seen, [true, false]);
  assert.deepEqual(results.map((r) => r.mode), ['schema', 'prompt']);
  const sum = R.summarize(results, {});
  assert.deepEqual(sum.map((s) => s.label), ['`m-a` · schema-enforced', '`m-a` · prompt only']);
});

test('a muse: model goes to the OpenAI-style API with the schema as response_format, the key as a bearer token, and its tokens are counted', async () => {
  const chunks = (obj) => new ReadableStream({ start(c) { c.enqueue(enc.encode('data: ' + JSON.stringify({ choices: [{ delta: { content: JSON.stringify(obj) } }] }) + '\n\n' + 'data: ' + JSON.stringify({ choices: [], usage: { prompt_tokens: 90, completion_tokens: 40, completion_tokens_details: { reasoning_tokens: 5 } } }) + '\n\ndata: [DONE]\n\n')); c.close(); } });
  const seen = [];
  const good = brief({ summary: 'About the lens and light beam.', tags: ['lens'] });
  const fetchFn = async (url, init) => {
    if (url.startsWith('https://api.meta.ai')) { seen.push({ url, headers: init.headers, body: JSON.parse(init.body) }); return { ok: true, body: chunks(good) }; }
    return { ok: true, body: sseBody(good, USAGE) };
  };
  const results = await runAll({ tasks: TASKS.slice(0, 1), models: ['muse:muse-x', 'gemini-y'], modes: ['schema', 'prompt'], apiKey: { gemini: 'G', muse: 'MUSE-KEY' }, fetchFn, paceMs: 0, sleep: async () => {} });
  assert.equal(seen.length, 2);
  assert.equal(seen[0].url, 'https://api.meta.ai/v1/chat/completions');
  assert.equal(seen[0].headers.authorization, 'Bearer MUSE-KEY');
  assert.equal(seen[0].body.model, 'muse-x');
  assert.equal(seen[0].body.response_format.type, 'json_schema');
  assert.equal(seen[0].body.response_format.json_schema.schema.type, 'object');
  assert.equal(seen[1].body.response_format, undefined);
  const o = results.find((r) => r.model === 'muse:muse-x' && r.mode === 'schema');
  assert.deepEqual(o.usage, { input: 90, output: 35, thoughts: 5 });
  assert.equal(o.success, true);
  assert.equal(R.summarize(results, {}).length, 4);
});

test('keys: Muse and Gemini are read separately, from the environment or .env, and a blank value counts as missing', () => {
  const fs = require('fs'), os = require('os'), path = require('path');
  const K = require('../bench/key.js');
  const saved = { g: process.env.GEMINI_API_KEY, m: process.env.MUSE_API_KEY }; delete process.env.GEMINI_API_KEY; delete process.env.MUSE_API_KEY;
  try {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pb-keys-'));
    const root = path.join(tmp, 'p'), home = path.join(tmp, 'h'); fs.mkdirSync(root); fs.mkdirSync(home);
    fs.writeFileSync(path.join(root, '.env'), 'GEMINI_API_KEY=g-key\nMUSE_API_KEY=\n');
    assert.equal(K.readKey(root, home), 'g-key');
    assert.equal(K.readMuseKey(root, home), '');
    fs.writeFileSync(path.join(root, '.env'), 'GEMINI_API_KEY=g-key\nMUSE_API_KEY=m-key\n');
    assert.equal(K.readMuseKey(root, home), 'm-key');
    assert.equal(K.readKey(root, home), 'g-key');
    fs.rmSync(tmp, { recursive: true, force: true });
  } finally { if (saved.g !== undefined) process.env.GEMINI_API_KEY = saved.g; if (saved.m !== undefined) process.env.MUSE_API_KEY = saved.m; }
});

test('the report merges several runs, the newest result wins, and "really paid" is $0 only for free-tier models', () => {
  const fs = require('fs'), os = require('os'), path = require('path');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pb-raw-'));
  const rec = (model, task, over) => ({ task, model, mode: 'schema', ok: true, validFirst: true, validFinal: true, retried: false, success: true, ttftMs: 100, totalMs: 200, usage: { input: 1000, output: 500, thoughts: 0 }, ...over });
  fs.writeFileSync(path.join(dir, 'raw-2026-01-01.json'), JSON.stringify({ when: '2026-01-01T00:00:00Z', paceMs: 10, results: [rec('g', 'a'), rec('m', 'a', { success: false })] }));
  fs.writeFileSync(path.join(dir, 'raw-2026-01-02.json'), JSON.stringify({ when: '2026-01-02T00:00:00Z', paceMs: 20, results: [rec('m', 'a'), rec('m', 'b')] }));
  const m = mergeRaw(dir);
  assert.equal(m.results.length, 3);
  assert.equal(m.results.find((r) => r.model === 'm' && r.task === 'a').success, true);
  assert.deepEqual([m.paceMs, m.when], [20, '2026-01-02']);
  const sum = R.summarize(m.results, { g: { input: 1, output: 1, free: true }, m: { input: 1, output: 2 } });
  const g = sum.find((s) => s.model === 'g'), mm = sum.find((s) => s.model === 'm');
  assert.deepEqual([g.free, g.paid], [true, 0]);
  assert.ok(Math.abs(mm.paid - 2 * (1000 + 1000) / 1e6) < 1e-12);
  assert.match(R.table(sum), /\$0 \(free tier\)/);
  assert.match(R.table(sum), /\| \$0\.0040 \|/);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('the main table holds the main models, "more models" the rest, and the README is rewritten only between its markers', () => {
  const fs = require('fs'), os = require('os'), path = require('path');
  const rec = (model, task) => ({ task, model, mode: 'schema', ok: true, validFirst: true, validFinal: true, retried: false, success: true, ttftMs: 100, totalMs: 200, usage: { input: 10, output: 5, thoughts: 0 } });
  const results = [rec('a', 't1'), rec('b', 't1'), rec('c', 't1')];
  const t = tables(results, {}, ['a', 'b']);
  assert.match(t.main, /`a`/); assert.match(t.main, /`b`/); assert.doesNotMatch(t.main, /`c`/);
  assert.match(t.other, /`c`/);
  const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'pb-readme-')), 'README.md');
  fs.writeFileSync(f, 'before\n<!-- results:start -->\nold table\n<!-- results:end -->\nafter\n');
  assert.equal(updateReadme(results, {}, f, ['a', 'b']), true);
  const out = fs.readFileSync(f, 'utf8');
  assert.ok(out.startsWith('before\n<!-- results:start -->\n') && out.endsWith('<!-- results:end -->\nafter\n'));
  assert.doesNotMatch(out, /old table/); assert.match(out, /More models tried/); assert.match(out, /`c`/);
  fs.writeFileSync(f, 'no markers here');
  assert.equal(updateReadme(results, {}, f, ['a']), false);
  assert.equal(fs.readFileSync(f, 'utf8'), 'no markers here');
});
