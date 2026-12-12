const test = require('node:test');
const assert = require('node:assert');
const O = require('../lib/ollama.js');
const S = require('../lib/schema.js');

const enc = new TextEncoder();
const streamOf = (chunks) => new ReadableStream({ start(c) { chunks.forEach((x) => c.enqueue(enc.encode(x))); c.close(); } });
const line = (content, extra) => JSON.stringify({ model: 'm', message: { role: 'assistant', content, ...(extra || {}) }, done: false }) + '\n';
const done = JSON.stringify({ model: 'm', done: true, done_reason: 'stop', prompt_eval_count: 70, eval_count: 30 }) + '\n';

test('the request: bearer key, schema as format, roles mapped, system first', () => {
  const r = O.buildRequest({ model: 'deepseek-x', apiKey: 'SECRET', system: 'sys', messages: [{ role: 'user', text: 'hi' }, { role: 'model', text: 'ok' }], schema: S.BRIEF_SCHEMA });
  assert.equal(r.url, 'https://ollama.com/api/chat');
  assert.equal(r.init.headers.authorization, 'Bearer SECRET');
  const b = JSON.parse(r.init.body);
  assert.deepEqual(b.messages.map((m) => m.role), ['system', 'user', 'assistant']);
  assert.equal(b.stream, true);
  assert.equal(b.format.type, 'object');
  assert.ok(!r.url.includes('SECRET'));
  assert.equal(JSON.parse(O.buildRequest({ model: 'm', messages: [] }).init.body).format, undefined);
  assert.equal(O.buildRequest({ model: 'm', messages: [] }).init.headers.authorization, undefined);
});

test('lines are read even when chunks cut them anywhere', async () => {
  const whole = line('{"a":') + line('1}') + done;
  for (const size of [1, 3, 8, 21, whole.length]) {
    const chunks = []; for (let i = 0; i < whole.length; i += size) chunks.push(whole.slice(i, i + size));
    const out = []; for await (const e of O.ndjsonEvents(streamOf(chunks))) out.push(e);
    assert.equal(out.length, 3, 'chunk size ' + size);
  }
});

test('streamGenerate streams the answer, skips thinking text, and counts tokens', async () => {
  let t = 0; const now = () => (t += 100);
  const fetchFn = async () => ({ ok: true, body: streamOf([line('', { thinking: 'let me think' }), line('{"a"'), line(':1}'), done]) });
  const seen = [];
  const r = await O.streamGenerate({ fetchFn, now, model: 'm', apiKey: 'k', messages: [], onText: (p, all) => seen.push(all) });
  assert.equal(r.text, '{"a":1}');
  assert.deepEqual(seen, ['{"a"', '{"a":1}']);
  assert.deepEqual(r.usage, { input: 70, output: 30, thoughts: 0 });
  assert.ok(r.ttftMs > 0 && r.totalMs >= r.ttftMs);
});

test('errors carry the status and the retry wait; an error line inside the stream is thrown', async () => {
  const res = { ok: false, status: 429, text: async () => '{"error":"too many requests"}', headers: { get: (h) => (h === 'retry-after' ? '12' : null) } };
  await assert.rejects(() => O.streamGenerate({ fetchFn: async () => res, model: 'm', apiKey: 'k', messages: [] }), (e) => e.name === 'OllamaError' && e.status === 429 && e.message === 'too many requests' && e.retryDelayMs === 12000);
  await assert.rejects(() => O.streamGenerate({ fetchFn: async () => ({ ok: true, body: streamOf(['{"error":"model overloaded"}\n']) }), model: 'm', apiKey: 'k', messages: [] }), /model overloaded/);
  await assert.rejects(() => O.streamGenerate({ fetchFn: async () => ({ ok: false, status: 401, text: async () => 'unauthorized', headers: { get: () => null } }), model: 'm', apiKey: 'k', messages: [] }), (e) => e.status === 401);
});

test('listModels reads /api/tags', async () => {
  const urls = [];
  const fetchFn = async (url, init) => { urls.push([url, init.headers.authorization]); return { ok: true, json: async () => ({ models: [{ name: 'deepseek-x:cloud', model: 'deepseek-x:cloud' }, { name: 'other' }] }) }; };
  const out = await O.listModels({ fetchFn, apiKey: 'k' });
  assert.deepEqual(out.map((m) => m.id), ['deepseek-x:cloud', 'other']);
  assert.deepEqual(urls[0], ['https://ollama.com/api/tags', 'Bearer k']);
});
