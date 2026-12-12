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

test('the loop reports each of its five steps as it happens: send, parse, validate each field, send the errors back, hand over', async () => {
  const bad = JSON.stringify({ ...good, tone: 'happy', key_points: ['only one point'] });
  const events = [];
  const s = scripted(bad, 'not json');
  const r = await B.runBrief({ generate: s.generate, doc, onStep: (e) => events.push(e) });
  assert.equal(r.ok, false);
  assert.deepEqual(events.map((e) => e.step + (e.attempt ? '.' + e.attempt : '')), ['1.1', '2.1', '3.1', '4.2', '1.2', '2.2', '5']);
  assert.equal(events[0].messages.length, 1);
  assert.equal(events[1].ok, true); assert.equal(events[1].text, bad);
  const f = events[2].fields;
  assert.deepEqual(f.map((x) => x.field), ['summary', 'key_points', 'tags', 'tone', 'reading_minutes']);
  assert.deepEqual(f.map((x) => x.ok), [true, false, true, false, true]);
  assert.match(f[1].errors[0], /needs at least 3 items but has 1/);
  assert.match(f[3].errors[0], /must be one of/);
  assert.match(events[3].message, /Your reply failed validation/);
  assert.equal(events[4].messages.length, 3); // the second request carries the bad reply and the errors
  assert.equal(events[5].ok, false); assert.match(events[5].error, /not valid JSON/);
  assert.equal(events[6].attempts, 2);
});

test('a valid first reply reports only steps 1 to 3, all fields ok', async () => {
  const events = [];
  await B.runBrief({ generate: scripted(JSON.stringify(good)).generate, doc, onStep: (e) => events.push(e) });
  assert.deepEqual(events.map((e) => e.step), [1, 2, 3]);
  assert.equal(events[2].valid, true);
  assert.ok(events[2].fields.every((x) => x.ok));
});

test('fieldReport puts unknown properties under "(other)"', () => {
  const rows = B.fieldReport(['$.mood is not allowed (unknown property)', '$.tags[0] does not match ^[a-z0-9-]{2,24}$ (got "A B")']);
  assert.deepEqual(rows.map((x) => x.field + ':' + x.ok), ['summary:true', 'key_points:true', 'tags:false', 'tone:true', 'reading_minutes:true', '(other):false']);
});

test('onStep may be async: the loop waits for it before the next step', async () => {
  const log = [];
  const s = scripted(JSON.stringify({ ...good, tone: 'happy' }), JSON.stringify(good));
  const generate = (m, i) => { log.push('generate ' + i.attempt); return s.generate(m, i); };
  await B.runBrief({ generate, doc, onStep: async (e) => { log.push('step ' + e.step + (e.attempt ? '.' + e.attempt : '')); await new Promise((r) => setTimeout(r, 5)); log.push('done ' + e.step); } });
  assert.deepEqual(log.filter((x) => /^(generate|step)/.test(x)), ['step 1.1', 'generate 1', 'step 2.1', 'step 3.1', 'step 4.2', 'step 1.2', 'generate 2', 'step 2.2', 'step 3.2']);
  assert.ok(log.indexOf('done 3') < log.indexOf('step 4.2'), 'step 4 starts only after step 3 has finished');
});
