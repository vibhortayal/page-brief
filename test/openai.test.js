const test = require('node:test');
const assert = require('node:assert');
const O = require('../lib/openai.js');
const S = require('../lib/schema.js');

const enc = new TextEncoder();
const streamOf = (chunks) => new ReadableStream({ start(c) { chunks.forEach((x) => c.enqueue(enc.encode(x))); c.close(); } });
const ev = (content, extra) => 'data: ' + JSON.stringify({ choices: [{ delta: { content, ...(extra || {}) } }] }) + '\n\n';

test('the request: bearer key, streaming with usage, roles mapped, schema as response_format', () => {
  const r = O.buildRequest({ model: 'muse-x', apiKey: 'SECRET', system: 'sys', messages: [{ role: 'user', text: 'hi' }, { role: 'model', text: 'ok' }], schema: S.BRIEF_SCHEMA });
  assert.equal(r.url, 'https://api.meta.ai/v1/chat/completions');
  assert.equal(r.init.headers.authorization, 'Bearer SECRET');
  assert.equal(r.init.headers.accept, 'text/event-stream');
  assert.ok(!r.url.includes('SECRET'));
  const b = JSON.parse(r.init.body);
  assert.deepEqual(b.messages.map((m) => m.role), ['system', 'user', 'assistant']);
  assert.deepEqual([b.stream, b.stream_options.include_usage], [true, true]);
  assert.equal(b.response_format.json_schema.strict, true);
  assert.equal(JSON.parse(O.buildRequest({ model: 'm', apiKey: 'k', messages: [] }).init.body).response_format, undefined);
});

test('streamGenerate streams the answer, ignores reasoning text, and counts tokens (reasoning counted apart)', async () => {
  let t = 0; const now = () => (t += 100);
  const usage = 'data: ' + JSON.stringify({ choices: [], usage: { prompt_tokens: 70, completion_tokens: 30, completion_tokens_details: { reasoning_tokens: 10 } } }) + '\n\n';
  const fetchFn = async () => ({ ok: true, body: streamOf([ev(null, { reasoning_content: 'hmm' }), ev('{"a"'), ev(':1}'), usage, 'data: [DONE]\n\n']) });
  const seen = [];
  const r = await O.streamGenerate({ fetchFn, now, model: 'm', apiKey: 'k', messages: [], onText: (p, all) => seen.push(all) });
  assert.equal(r.text, '{"a":1}');
  assert.deepEqual(seen, ['{"a"', '{"a":1}']);
  assert.deepEqual(r.usage, { input: 70, output: 20, thoughts: 10 });
  assert.ok(r.ttftMs > 0 && r.totalMs >= r.ttftMs);
});

test('errors carry the status, the message and the retry wait', async () => {
  const res = { ok: false, status: 429, text: async () => JSON.stringify({ error: { message: 'rate limited', type: 'rate_limit' } }), headers: { get: (h) => (h === 'retry-after' ? '7' : null) } };
  await assert.rejects(() => O.streamGenerate({ fetchFn: async () => res, model: 'm', apiKey: 'k', messages: [] }), (e) => e.name === 'ApiError' && e.status === 429 && e.message === 'rate limited' && e.retryDelayMs === 7000);
  await assert.rejects(() => O.streamGenerate({ fetchFn: async () => ({ ok: false, status: 401, text: async () => 'nope', headers: { get: () => null } }), model: 'm', apiKey: 'k', messages: [] }), (e) => e.status === 401);
  await assert.rejects(() => O.streamGenerate({ fetchFn: async () => ({ ok: true, body: streamOf(['data: {"error":{"message":"overloaded","code":503}}\n\n']) }), model: 'm', apiKey: 'k', messages: [] }), /overloaded/);
});

test('listModels reads /models', async () => {
  const urls = [];
  const fetchFn = async (url, init) => { urls.push([url, init.headers.authorization]); return { ok: true, json: async () => ({ data: [{ id: 'muse-spark-1.1' }, { id: 'muse-spark-open' }] }) }; };
  const out = await O.listModels({ fetchFn, apiKey: 'k' });
  assert.deepEqual(out.map((m) => m.id), ['muse-spark-1.1', 'muse-spark-open']);
  assert.deepEqual(urls[0], ['https://api.meta.ai/v1/models', 'Bearer k']);
});
