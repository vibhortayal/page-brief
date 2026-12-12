// Page Brief in real Chromium. The Gemini API is faked: the extension and the page are real.
const base = require('@playwright/test');
const { expect } = base;
const fs = require('fs');
const os = require('os');
const path = require('path');
const { build } = require('./build');

const EXT = build();
const ARTICLE = 'https://article.example/post';
const HTML = '<!doctype html><title>The Lighthouse Lens</title><article><h1>The Lighthouse Lens</h1><p>A Fresnel lens bends light from a lamp into a narrow beam that sailors can see for many miles. It replaced mirrors in the nineteenth century and made lighthouses far brighter and cheaper to run.</p></article>';
const GOOD = { summary: 'Fresnel lenses made lighthouse beams brighter and cheaper.', key_points: ['A Fresnel lens bends lamp light into a beam.', 'Sailors can see the beam for miles.', 'It replaced mirrors in the 1800s.'], tags: ['lighthouse', 'optics'], tone: 'positive', reading_minutes: 2 };
const sse = (obj, usage) => 'data: ' + JSON.stringify({ candidates: [{ content: { parts: [{ text: typeof obj === 'string' ? obj : JSON.stringify(obj) }] } }], ...(usage ? { usageMetadata: usage } : {}) }) + '\n\n';
const USAGE = { promptTokenCount: 120, candidatesTokenCount: 60, thoughtsTokenCount: 0 };

const test = base.test.extend({
  context: async ({}, use) => { // eslint-disable-line no-empty-pattern
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pb-e2e-'));
    const context = await base.chromium.launchPersistentContext(dir, { channel: 'chromium', headless: true, args: ['--disable-extensions-except=' + EXT, '--load-extension=' + EXT] });
    await use(context);
    await context.close();
    fs.rmSync(dir, { recursive: true, force: true });
  },
  api: async ({ context }, use) => {
    const api = { calls: [], replies: [], status: 200 };
    await context.route('https://article.example/**', (r) => r.fulfill({ contentType: 'text/html', body: HTML }));
    await context.route('https://generativelanguage.googleapis.com/**', async (route) => {
      const req = route.request();
      if (req.method() === 'GET') {
        return route.fulfill({ contentType: 'application/json', body: JSON.stringify({ models: [
          { name: 'models/gemini-test-flash-lite', displayName: 'Test Flash-Lite', supportedGenerationMethods: ['generateContent'] },
          { name: 'models/gemini-test-flash', displayName: 'Test Flash', supportedGenerationMethods: ['generateContent'] },
          { name: 'models/text-embedding-x', supportedGenerationMethods: ['embedContent'] }] }) });
      }
      api.calls.push({ url: req.url(), headers: req.headers(), body: JSON.parse(req.postData()) });
      if (api.status !== 200) return route.fulfill({ status: api.status, contentType: 'application/json', body: JSON.stringify({ error: { code: api.status, message: 'Quota exceeded for this model', details: [{ retryDelay: '31s' }] } }) });
      const reply = api.replies[api.calls.length - 1] ?? GOOD;
      return route.fulfill({ contentType: 'text/event-stream', body: sse(reply, USAGE) });
    });
    await use(api);
  },
  panel: async ({ context, api }, use) => { // eslint-disable-line no-unused-vars
    let [sw] = context.serviceWorkers();
    if (!sw) sw = await context.waitForEvent('serviceworker');
    const id = new URL(sw.url()).host;
    const page = await context.newPage();
    await page.goto(ARTICLE);
    const tab = await sw.evaluate(async (u) => { const t = (await chrome.tabs.query({})).find((x) => x.url === u); return { id: t.id, windowId: t.windowId, url: t.url, title: t.title, active: true }; }, ARTICLE);
    const panel = await context.newPage();
    // The real side panel asks for the page you are on; a test tab cannot be "the active tab of the window", so say which one.
    await panel.addInitScript((t) => { chrome.tabs.query = async () => [t]; }, tab);
    await panel.goto(`chrome-extension://${id}/sidepanel.html`);
    panel.sw = sw;
    await use(panel);
  }
});

async function withKey(panel, key = 'TEST-KEY-123') {
  await panel.locator('#key').fill(key);
  await panel.locator('#saveKey').click();
  await expect(panel.locator('#model option')).toHaveCount(2); // the list-models call filtered out the embedding model
}

test('no key: it says so and calls nothing', async ({ panel, api }) => {
  await panel.locator('#brief').click();
  await expect(panel.locator('#status')).toContainText('Paste your Gemini API key first');
  expect(api.calls).toEqual([]);
});

test('the key is saved, the model list comes from the key, and flash-lite is preferred', async ({ panel }) => {
  await withKey(panel);
  await expect(panel.locator('#model')).toHaveValue('gemini-test-flash-lite');
  expect((await panel.sw.evaluate(() => chrome.storage.local.get('apiKey'))).apiKey).toBe('TEST-KEY-123');
  await expect(panel.locator('#key')).toHaveValue('');
});

test('a valid first reply: streamed text, a brief, "Valid on the first try", one call with the schema and the key in a header', async ({ panel, api }) => {
  await withKey(panel);
  await panel.locator('#brief').click();
  await expect(panel.locator('#badge')).toHaveText('Valid on the first try');
  await expect(panel.locator('#summary')).toHaveText(GOOD.summary);
  await expect(panel.locator('#points li')).toHaveText(GOOD.key_points);
  await expect(panel.locator('#tags span')).toHaveText(GOOD.tags);
  await expect(panel.locator('#meta')).toContainText('positive');
  await expect(panel.locator('#raw')).toContainText('"summary"');
  await expect(panel.locator('#stats')).toContainText('gemini-test-flash-lite');
  await expect(panel.locator('#stats')).toContainText('120 tokens in, 60 out · 1 chunks · 1 call');
  await expect(panel.locator('#problems')).toBeHidden();
  expect(api.calls.length).toBe(1);
  const c = api.calls[0];
  expect(c.url).toContain('models/gemini-test-flash-lite:streamGenerateContent?alt=sse');
  expect(c.url).not.toContain('TEST-KEY-123');
  expect(c.headers['x-goog-api-key']).toBe('TEST-KEY-123');
  expect(c.body.generationConfig.responseMimeType).toBe('application/json');
  expect(c.body.generationConfig.responseSchema.type).toBe('OBJECT');
  expect(c.body.contents[0].parts[0].text).toContain('A Fresnel lens bends light');
  expect(c.body.contents[0].parts[0].text).toContain('Address: https://article.example/post');
});

test('an invalid reply is retried once with the error message, then accepted', async ({ panel, api }) => {
  api.replies = [{ ...GOOD, tone: 'excited', key_points: ['one', 'two', 'three', 'four', 'five', 'six', 'seven'] }, GOOD];
  await withKey(panel);
  await panel.locator('#brief').click();
  await expect(panel.locator('#badge')).toHaveText('Fixed on the retry');
  await expect(panel.locator('#problems')).toBeVisible();
  await expect(panel.locator('#errors')).toContainText('$.tone must be one of');
  await expect(panel.locator('#errors')).toContainText('$.key_points needs at most 5 items but has 7');
  await expect(panel.locator('#stats')).toContainText('2 calls');
  expect(api.calls.length).toBe(2);
  const msgs = api.calls[1].body.contents;
  expect(msgs.map((m) => m.role)).toEqual(['user', 'model', 'user']);
  expect(msgs[2].parts[0].text).toContain('Your reply failed validation');
  expect(msgs[2].parts[0].text).toContain('$.tone must be one of');
});

test('two bad replies: it stops after one retry and says so', async ({ panel, api }) => {
  api.replies = ['not json at all', '{"summary":"too short"}'];
  await withKey(panel);
  await panel.locator('#brief').click();
  await expect(panel.locator('#badge')).toHaveText('Still invalid after one retry');
  await expect(panel.locator('#status')).toContainText('never matched the schema');
  await expect(panel.locator('#points')).toContainText('$.summary is too short');
  expect(api.calls.length).toBe(2);
});

test('the demo switch breaks the first reply on purpose, and the retry uses the schema', async ({ panel, api }) => {
  api.replies = [{ ...GOOD, tone: 'excited' }, GOOD];
  await withKey(panel);
  await panel.locator('#demoBreak').check();
  await panel.locator('#brief').click();
  await expect(panel.locator('#badge')).toHaveText('Fixed on the retry');
  expect(api.calls[0].body.generationConfig.responseSchema).toBeUndefined();
  expect(api.calls[0].body.systemInstruction.parts[0].text).toContain('7 key_points');
  expect(api.calls[1].body.generationConfig.responseSchema.type).toBe('OBJECT');
  expect(api.calls[1].body.systemInstruction.parts[0].text).not.toContain('7 key_points');
});

test('the free-tier limit is explained with the wait time', async ({ panel, api }) => {
  await withKey(panel);
  api.status = 429;
  await panel.locator('#brief').click();
  await expect(panel.locator('#status')).toContainText('Free-tier limit reached: try again in 31 s');
  await expect(panel.locator('#brief')).toBeEnabled();
});

test('selected text is briefed instead of the whole page', async ({ context, panel, api }) => {
  await withKey(panel);
  const page = context.pages().find((p) => p.url() === ARTICLE);
  await page.evaluate(() => { const p = document.querySelector('p'); const r = document.createRange(); r.selectNodeContents(p); getSelection().removeAllRanges(); getSelection().addRange(r); });
  await panel.locator('#brief').click();
  await expect(panel.locator('#badge')).toBeVisible();
  expect(api.calls[0].body.contents[0].parts[0].text).toContain('Selected text:');
});

test('the page text is never put in the panel as HTML', async ({ panel, api }) => {
  api.replies = [{ ...GOOD, summary: '<img src=x onerror=window.__pwned=1> is only text here, not markup.' }];
  await withKey(panel);
  await panel.locator('#brief').click();
  await expect(panel.locator('#summary')).toContainText('<img src=x');
  expect(await panel.evaluate(() => window.__pwned)).toBeUndefined();
  expect(await panel.locator('#summary img').count()).toBe(0);
});

test('prompt-only mode sends no response schema, so the model can really break it, and the check and retry still work', async ({ panel, api }) => {
  api.replies = [{ ...GOOD, key_points: ['only two points here', 'and the second point'] }, GOOD];
  await withKey(panel);
  await panel.locator('#promptOnly').check();
  await panel.locator('#brief').click();
  await expect(panel.locator('#badge')).toHaveText('Fixed on the retry');
  await expect(panel.locator('#errors')).toContainText('$.key_points needs at least 3 items but has 2');
  expect(api.calls[0].body.generationConfig.responseSchema).toBeUndefined();
  expect(api.calls[0].body.systemInstruction.parts[0].text).not.toContain('7 key_points');
  expect(api.calls[1].body.generationConfig.responseSchema).toBeUndefined();
  expect((await panel.sw.evaluate(() => chrome.storage.local.get('promptOnly'))).promptOnly).toBe(true);
});

test('after two bad replies the case is handed to a person: they correct the reply with live checks, then use it', async ({ panel, api }) => {
  api.replies = ['not json at all', JSON.stringify({ summary: 'too short', key_points: ['one only here'], tags: ['Bad Tag'], tone: 'neutral', reading_minutes: 2 })];
  await withKey(panel);
  await panel.locator('#brief').click();
  await expect(panel.locator('#badge')).toHaveText('Still invalid after one retry');
  await expect(panel.locator('#handoff')).toBeVisible();
  await expect(panel.locator('#status')).toContainText('A person needs to look at it');
  expect(api.calls.length).toBe(2);
  // The box holds the last reply, and the same checks run as they type.
  await expect(panel.locator('#fix')).toHaveValue(/"summary": "too short"/);
  await expect(panel.locator('#fixErrors')).toContainText('$.summary is too short');
  await expect(panel.locator('#useFix')).toBeDisabled();
  await panel.locator('#fix').fill(JSON.stringify({ ...GOOD, tone: 'angry' }));
  await expect(panel.locator('#fixErrors')).toContainText('$.tone must be one of');
  await expect(panel.locator('#useFix')).toBeDisabled();
  await panel.locator('#fix').fill(JSON.stringify(GOOD));
  await expect(panel.locator('#fixErrors')).toContainText('Valid. This matches the schema.');
  await expect(panel.locator('#useFix')).toBeEnabled();
  await panel.locator('#useFix').click();
  await expect(panel.locator('#badge')).toHaveText('Fixed by a person');
  await expect(panel.locator('#summary')).toHaveText(GOOD.summary);
  await expect(panel.locator('#points li')).toHaveText(GOOD.key_points);
  await expect(panel.locator('#handoff')).toBeHidden();
  expect(api.calls.length).toBe(2); // a person fixing it does not call the model again
});

test('the report can be copied, and it holds the replies and errors but not the page text', async ({ panel, api }) => {
  api.replies = ['not json at all', '{"summary":"too short"}'];
  await withKey(panel);
  // Catch what the button writes to the clipboard (a test cannot grant the clipboard to an extension page).
  await panel.evaluate(() => { window.__copied = ''; navigator.clipboard.writeText = async (t) => { window.__copied = t; }; });
  await panel.locator('#brief').click();
  await expect(panel.locator('#handoff')).toBeVisible();
  await panel.locator('#copyReport').click();
  await expect(panel.locator('#reportMsg')).toContainText('Report copied');
  const text = await panel.evaluate(() => window.__copied);
  expect(text).toContain('failed validation after one retry');
  expect(text).toContain('Model: gemini-test-flash-lite');
  expect(text).toContain('Page: The Lighthouse Lens (https://article.example/post)');
  expect(text).toContain('not valid JSON');
  expect(text).toContain('$.summary is too short');
  expect(text).not.toContain('A Fresnel lens bends light');
});

test('no hand-off box when the reply was fine, or fixed by the retry', async ({ panel, api }) => {
  api.replies = [{ ...GOOD, tone: 'excited' }, GOOD];
  await withKey(panel);
  await panel.locator('#brief').click();
  await expect(panel.locator('#badge')).toHaveText('Fixed on the retry');
  await expect(panel.locator('#handoff')).toBeHidden();
});
