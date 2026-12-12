const test = require('node:test');
const assert = require('node:assert');
const G = require('../lib/gemini.js');
const S = require('../lib/schema.js');

const enc = new TextEncoder();
const streamOf = (chunks) => new ReadableStream({ start(c) { chunks.forEach((x) => c.enqueue(enc.encode(x))); c.close(); } });
const ev = (text, extra) => 'data: ' + JSON.stringify({ candidates: [{ content: { parts: [{ text }] } }], ...extra }) + '\n\n';
const collect = async (stream) => { const out = []; for await (const e of G.sseEvents(stream)) out.push(e); return out; };

test('the request puts the key in a header, never in the address, and asks for JSON in the schema', () => {
  const r = G.buildRequest({ model: 'gemini-x', apiKey: 'SECRET', system: 'sys', messages: [{ role: 'user', text: 'hi' }], schema: S.toGeminiSchema(S.BRIEF_SCHEMA) });
  assert.ok(!r.url.includes('SECRET'));
  assert.equal(r.init.headers['x-goog-api-key'], 'SECRET');
  assert.match(r.url, /models\/gemini-x:streamGenerateContent\?alt=sse$/);
  const body = JSON.parse(r.init.body);
  assert.equal(body.systemInstruction.parts[0].text, 'sys');
  assert.equal(body.generationConfig.responseMimeType, 'application/json');
  assert.equal(body.generationConfig.responseSchema.type, 'OBJECT');
  assert.deepEqual(body.contents, [{ role: 'user', parts: [{ text: 'hi' }] }]);
});

test('without a schema there is no JSON mode', () => {
  const body = JSON.parse(G.buildRequest({ model: 'm', apiKey: 'k', messages: [{ role: 'user', text: 'hi' }] }).init.body);
  assert.equal(body.generationConfig.responseMimeType, undefined);
});

test('server-sent events are read even when chunks cut them anywhere', async () => {
  const whole = ev('{"a":') + ev('1}');
  for (const size of [1, 2, 3, 7, 11, whole.length]) {
    const chunks = []; for (let i = 0; i < whole.length; i += size) chunks.push(whole.slice(i, i + size));
    const out = await collect(streamOf(chunks));
    assert.equal(out.length, 2, 'chunk size ' + size);
    assert.equal(out[0].candidates[0].content.parts[0].text, '{"a":');
  }
});

test('CRLF line ends, a last event with no blank line, and [DONE] are handled', async () => {
  const out = await collect(streamOf(['data: {"x":1}\r\n\r\n', 'data: [DONE]\n\n', 'data: {"x":2}']));
  assert.deepEqual(out, [{ x: 1 }, { x: 2 }]);
});

test('multi-byte characters split across chunks come out whole', async () => {
  const bytes = enc.encode(ev('héllo wörld ✓'));
  const chunks = []; for (let i = 0; i < bytes.length; i += 5) chunks.push(bytes.slice(i, i + 5));
  const stream = new ReadableStream({ start(c) { chunks.forEach((x) => c.enqueue(x)); c.close(); } });
  const out = await collect(stream);
  assert.equal(out[0].candidates[0].content.parts[0].text, 'héllo wörld ✓');
});

test('streamGenerate calls onText as text arrives and reports first-token time, total time and tokens', async () => {
  let t = 1000;
  const now = () => (t += 100);
  const fetchFn = async () => ({ ok: true, body: streamOf([ev('{"a"'), ev(':1}', { usageMetadata: { promptTokenCount: 50, candidatesTokenCount: 7, thoughtsTokenCount: 3 } })]) });
  const seen = [];
  const r = await G.streamGenerate({ fetchFn, now, model: 'm', apiKey: 'k', messages: [{ role: 'user', text: 'x' }], onText: (piece, all) => seen.push([piece, all]) });
  assert.equal(r.text, '{"a":1}');
  assert.deepEqual(seen, [['{"a"', '{"a"'], [':1}', '{"a":1}']]);
  assert.ok(r.ttftMs > 0 && r.totalMs >= r.ttftMs);
  assert.deepEqual(r.usage, { input: 50, output: 7, thoughts: 3 });
  assert.equal(r.chunks, 2);
});

test('thought parts are not shown as the reply', async () => {
  const fetchFn = async () => ({ ok: true, body: streamOf(['data: ' + JSON.stringify({ candidates: [{ content: { parts: [{ text: 'thinking...', thought: true }, { text: '{"ok":true}' }] } }] }) + '\n\n']) });
  const r = await G.streamGenerate({ fetchFn, model: 'm', apiKey: 'k', messages: [] });
  assert.equal(r.text, '{"ok":true}');
});

test('an HTTP error carries the status, the message and the retry delay for a rate limit', async () => {
  const body = JSON.stringify({ error: { code: 429, message: 'Quota exceeded', details: [{ '@type': 'type.googleapis.com/google.rpc.RetryInfo', retryDelay: '31s' }] } });
  const fetchFn = async () => ({ ok: false, status: 429, text: async () => body });
  await assert.rejects(() => G.streamGenerate({ fetchFn, model: 'm', apiKey: 'k', messages: [] }), (e) => e.name === 'GeminiError' && e.status === 429 && e.message === 'Quota exceeded' && e.retryDelayMs === 31000);
});

test('an error event inside the stream is thrown', async () => {
  const fetchFn = async () => ({ ok: true, body: streamOf(['data: {"error":{"code":503,"message":"overloaded"}}\n\n']) });
  await assert.rejects(() => G.streamGenerate({ fetchFn, model: 'm', apiKey: 'k', messages: [] }), /overloaded/);
});

test('listModels keeps text models that can stream and follows pages', async () => {
  const pages = [
    { models: [{ name: 'models/gemini-a-flash-lite', displayName: 'A', supportedGenerationMethods: ['generateContent', 'countTokens'] }, { name: 'models/gemini-a-embedding', supportedGenerationMethods: ['embedContent'] }, { name: 'models/gemini-a-flash-image', supportedGenerationMethods: ['generateContent'] }, { name: 'models/gemma-3', supportedGenerationMethods: ['generateContent'] }, { name: 'models/gemini-3.5-transcribe', supportedGenerationMethods: ['generateContent'] }, { name: 'models/gemini-nano-banana-3', supportedGenerationMethods: ['generateContent'] }, { name: 'models/gemini-live-x', supportedGenerationMethods: ['bidiGenerateContent'] }], nextPageToken: 'p2' },
    { models: [{ name: 'models/gemini-b-flash', displayName: 'B', supportedGenerationMethods: ['generateContent'] }] }
  ];
  const urls = [];
  const fetchFn = async (url) => { urls.push(url); return { ok: true, json: async () => pages[urls.length - 1] }; };
  const out = await G.listModels({ fetchFn, apiKey: 'k' });
  assert.deepEqual(out.map((m) => m.id), ['gemini-a-flash-lite', 'gemini-b-flash']);
  assert.match(urls[1], /pageToken=p2/);
});
