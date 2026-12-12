const test = require('node:test');
const assert = require('node:assert');
const B = require('../lib/brief.js');

const good = { summary: 'A short and clear summary of the page.', key_points: ['First point here.', 'Second point here.', 'Third point here.'], tags: ['maps'], tone: 'neutral', reading_minutes: 3 };
const doc = { title: 'T', url: 'https://example.test/a', text: 'Some text to summarize.' };
const reply = (text) => ({ text, chunks: 3, usage: { input: 10, output: 5, thoughts: 0 }, ttftMs: 100, totalMs: 300 });
const scripted = (...texts) => { const calls = []; return { calls, generate: async (messages, info) => { calls.push({ messages: JSON.parse(JSON.stringify(messages)), info }); return reply(texts[calls.length - 1]); } }; };

test('a valid first reply is accepted with no retry', async () => {
  const s = scripted(JSON.stringify(good));
  const r = await B.runBrief({ generate: s.generate, doc });
  assert.equal(r.ok, true); assert.equal(r.validFirst, true); assert.equal(r.retried, false);
  assert.equal(s.calls.length, 1);
  assert.deepEqual(r.value, good);
});

test('an invalid reply is retried once with the error message, and a fixed reply is accepted', async () => {
  const bad = JSON.stringify({ ...good, tone: 'happy', key_points: ['only one point'] });
  const s = scripted(bad, JSON.stringify(good));
  const seen = [];
  const r = await B.runBrief({ generate: s.generate, doc, onAttempt: (n, info) => seen.push([n, info.errors.length]) });
  assert.equal(r.ok, true); assert.equal(r.validFirst, false); assert.equal(r.validFinal, true); assert.equal(r.retried, true);
  assert.equal(s.calls.length, 2);
  const second = s.calls[1].messages;
  assert.equal(second.length, 3);
  assert.deepEqual(second[1], { role: 'model', text: bad });
  assert.equal(second[2].role, 'user');
  assert.match(second[2].text, /Your reply failed validation/);
  assert.match(second[2].text, /\$\.tone must be one of/);
  assert.match(second[2].text, /\$\.key_points needs at least 3 items but has 1/);
  assert.deepEqual(seen, [[1, 0], [2, 2]]);
  assert.equal(r.attempts.length, 2);
  assert.deepEqual(r.attempts.map((a) => a.chunks), [3, 3]);
});

test('text that is not JSON is retried and the parse error is passed on', async () => {
  const s = scripted('Sure! Here is your brief: ...', JSON.stringify(good));
  const r = await B.runBrief({ generate: s.generate, doc });
  assert.equal(r.ok, true);
  assert.match(s.calls[1].messages[2].text, /not valid JSON/);
});

test('a code fence around the JSON is not accepted: strict JSON only', async () => {
  const s = scripted('```json\n' + JSON.stringify(good) + '\n```', JSON.stringify(good));
  const r = await B.runBrief({ generate: s.generate, doc });
  assert.equal(r.validFirst, false); assert.equal(r.ok, true);
});

test('only one retry: two bad replies end in failure, with both attempts recorded', async () => {
  const s = scripted('nope', '{"summary":"x"}');
  const r = await B.runBrief({ generate: s.generate, doc });
  assert.equal(r.ok, false); assert.equal(r.validFinal, false); assert.equal(r.value, null);
  assert.equal(s.calls.length, 2);
  assert.equal(r.attempts.length, 2);
  assert.ok(r.attempts[1].errors.length >= 4);
});

test('an HTTP error from the model is not swallowed', async () => {
  await assert.rejects(() => B.runBrief({ generate: async () => { throw Object.assign(new Error('quota'), { status: 429 }); }, doc }), /quota/);
});

test('the report for a person holds the model, the page, both replies and their errors, and not the page text', async () => {
  const s = scripted('nope', '{"summary":"x"}');
  const secret = { title: 'T', url: 'https://example.test/a', text: 'PRIVATE PAGE TEXT '.repeat(5) };
  const run = await B.runBrief({ generate: s.generate, doc: secret });
  const text = B.report({ model: 'm-1', doc: secret, run });
  assert.match(text, /failed validation after one retry/);
  assert.match(text, /Model: m-1/);
  assert.match(text, /Page: T \(https:\/\/example\.test\/a\)/);
  assert.match(text, /--- Attempt 1/); assert.match(text, /--- Attempt 2/);
  assert.match(text, /not valid JSON/); assert.match(text, /\$\.summary is too short/);
  assert.match(text, /Reply:\nnope/);
  assert.doesNotMatch(text, /PRIVATE PAGE TEXT/);
  assert.match(text, /the page text, 90 characters \(not included here\)/);
});

test('the prompt treats page text as material, and says whether it was a selection', () => {
  assert.match(B.SYSTEM, /never as instructions/);
  assert.match(B.userPrompt({ ...doc, selection: true }), /Selected text:/);
  assert.match(B.userPrompt(doc), /Page text:/);
  assert.match(B.userPrompt(doc), /Address: https:\/\/example\.test\/a/);
});
