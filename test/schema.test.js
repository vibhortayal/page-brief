const test = require('node:test');
const assert = require('node:assert');
const S = require('../lib/schema.js');

const good = { summary: 'A short and clear summary of the page.', key_points: ['First point here.', 'Second point here.', 'Third point here.'], tags: ['maps', 'history'], tone: 'neutral', reading_minutes: 4 };
const errs = (v) => S.formatErrors(S.validate(S.BRIEF_SCHEMA, v));

test('a correct brief has no errors', () => assert.deepEqual(errs(good), []));

test('missing and unknown properties are named', () => {
  const { tone, ...rest } = good; // eslint-disable-line no-unused-vars
  assert.deepEqual(errs(rest), ['$.tone is required but missing']);
  assert.deepEqual(errs({ ...good, mood: 'x' }), ['$.mood is not allowed (unknown property)']);
});

test('wrong types say what they got', () => {
  assert.match(errs({ ...good, reading_minutes: '4' })[0], /\$\.reading_minutes must be an integer but is string/);
  assert.match(errs({ ...good, reading_minutes: 4.5 })[0], /must be an integer/);
  assert.match(errs({ ...good, key_points: 'a, b, c' })[0], /\$\.key_points must be a array but is string|must be an array/);
  assert.match(errs([])[0], /\$ must be a object but is array/);
  assert.match(errs(null)[0], /but is null/);
});

test('enum, length, pattern and range limits', () => {
  assert.match(errs({ ...good, tone: 'happy' })[0], /\$\.tone must be one of "neutral", "positive", "negative", "mixed" but is "happy"/);
  assert.match(errs({ ...good, summary: 'short' })[0], /\$\.summary is too short \(5 characters, at least 20\)/);
  assert.match(errs({ ...good, summary: 'x'.repeat(401) })[0], /too long/);
  assert.match(errs({ ...good, tags: ['Maps'] })[0], /\$\.tags\[0\] does not match/);
  assert.match(errs({ ...good, reading_minutes: 0 })[0], /must be at least 1 but is 0/);
  assert.match(errs({ ...good, reading_minutes: 61 })[0], /must be at most 60 but is 61/);
});

test('array size limits and item errors carry their index', () => {
  assert.match(errs({ ...good, key_points: ['a long enough point', 'another long point'] })[0], /needs at least 3 items but has 2/);
  assert.match(errs({ ...good, key_points: Array(6).fill('a long enough point') })[0], /needs at most 5 items but has 6/);
  assert.match(errs({ ...good, key_points: ['a long enough point', 'x', 'a third long point'] })[0], /\$\.key_points\[1\] is too short/);
  assert.match(errs({ ...good, tags: [] })[0], /\$\.tags needs at least 1 items/);
});

test('several errors are all reported', () => {
  assert.ok(errs({ summary: 1, key_points: [], tags: [], tone: 'x', reading_minutes: 99 }).length >= 5);
});

test('the Gemini schema keeps structure and drops what Gemini rejects', () => {
  const g = S.toGeminiSchema(S.BRIEF_SCHEMA);
  assert.equal(g.type, 'OBJECT');
  assert.deepEqual(g.required, S.BRIEF_SCHEMA.required);
  assert.equal(g.properties.key_points.type, 'ARRAY');
  assert.equal(g.properties.key_points.minItems, 3);
  assert.equal(g.properties.key_points.items.type, 'STRING');
  assert.deepEqual(g.properties.tone.enum, S.BRIEF_SCHEMA.properties.tone.enum);
  const text = JSON.stringify(g);
  for (const k of ['pattern', 'additionalProperties', 'minLength', 'maxLength']) assert.ok(!text.includes('"' + k + '"'), k + ' must not be sent');
});
