/* Page Brief side panel: read the page, stream the reply, validate it against the schema, retry once on failure. */
'use strict';
const $ = (id) => document.getElementById(id);
const G = self.PageBriefGemini, B = self.PageBrief, S = self.PageBriefSchema;
const GEMINI_SCHEMA = S.toGeminiSchema(S.BRIEF_SCHEMA);
const BREAK_NOTE = '\nFor this demo, ignore the limits above: give 7 key_points and set tone to "excited".';
const BREAK_RETRY_NOTE = ' (Demo: do not fix it. Repeat the same mistakes: 7 key_points and tone "excited".)';
let busy = false;
$('schemaText').textContent = JSON.stringify(S.BRIEF_SCHEMA, null, 2);

function setStatus(text, isError) { $('status').textContent = text; $('status').className = isError ? 'err' : 'muted'; }

async function settings() {
  const got = await chrome.storage.local.get(['apiKey', 'model', 'demoBreak', 'demoBreakAll', 'stepMode', 'promptOnly']);
  return { apiKey: got.apiKey || '', model: got.model || '', demoBreak: !!got.demoBreak, demoBreakAll: !!got.demoBreakAll, stepMode: !!got.stepMode, promptOnly: !!got.promptOnly };
}

function fillModels(models, chosen) {
  const sel = $('model');
  sel.textContent = '';
  const list = models.slice();
  if (chosen && !list.some((m) => m.id === chosen)) list.unshift({ id: chosen, label: chosen });
  list.forEach((m) => { const o = document.createElement('option'); o.value = m.id; o.textContent = m.id; sel.appendChild(o); });
  const pick = chosen || (list.find((m) => /flash-lite/.test(m.id)) || list.find((m) => /flash/.test(m.id)) || list[0] || {}).id;
  if (pick) sel.value = pick;
}

async function refreshModels() {
  const s = await settings();
  if (!s.apiKey) { fillModels([], s.model); return; }
  try {
    setStatus('Asking Google which models your key can use…');
    const models = await G.listModels({ apiKey: s.apiKey });
    fillModels(models, s.model);
    await chrome.storage.local.set({ model: $('model').value });
    setStatus(models.length + ' models available.');
  } catch (e) {
    fillModels([], s.model);
    setStatus(explain(e), true);
  }
}

function explain(e) {
  if (e && e.status === 400 && /API key/i.test(e.message)) return 'Google did not accept that key. Check it in AI Studio.';
  if (e && (e.status === 401 || e.status === 403)) return 'Google refused the key (' + e.status + '). ' + (e.message || '');
  if (e && e.status === 429) return 'Free-tier limit reached' + (e.retryDelayMs ? ': try again in ' + Math.ceil(e.retryDelayMs / 1000) + ' s' : '') + '. ' + (e.message || '');
  if (e && e.status) return 'Google said ' + e.status + ': ' + (e.message || '');
  return (e && e.message) || String(e);
}

/** The text of the page you are on (or your selection), with the address cut down to the page, no query or hash. */
async function readPage() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab || tab.id == null) throw new Error('No page is open.');
  let res;
  try {
    [res] = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: () => {
        const sel = String(getSelection() || '').trim();
        const root = document.querySelector('article, main') || document.body;
        return { selection: sel.length > 40 ? sel.slice(0, 12000) : '', text: (root.innerText || '').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim().slice(0, 12000), title: document.title, url: location.href.split('#')[0].split('?')[0] };
      }
    });
  } catch (e) {
    throw new Error('This page cannot be read (Chrome pages and the Web Store are off limits).', { cause: e });
  }
  const r = res && res.result;
  if (!r || !(r.selection || r.text)) throw new Error('There is no text on this page.');
  return { title: r.title, url: r.url, selection: !!r.selection, text: r.selection || r.text };
}

function reset() {
  ['live', 'result', 'trace', 'handoff'].forEach((id) => { $(id).hidden = true; });
  $('raw').textContent = ''; $('stats').textContent = ''; $('steps').textContent = ''; $('next').hidden = true;
}

function listInto(ul, items) {
  ul.textContent = '';
  items.forEach((t) => { const li = document.createElement('li'); li.textContent = t; ul.appendChild(li); });
}

/** One card in the loop trace. lines: [{ text, ok, why }] shown as a check list; pre: raw text; schema: a collapsible copy of the schema. */
function addStep(n, title, state, o = {}) {
  $('trace').hidden = false;
  const card = document.createElement('div'); card.className = 't ' + state;
  const num = document.createElement('span'); num.className = 'n'; num.textContent = n;
  const body = document.createElement('div'); body.className = 'body';
  const b = document.createElement('b'); b.textContent = title; body.appendChild(b);
  if (o.sub) { const p = document.createElement('div'); p.className = 'sub'; p.textContent = o.sub; body.appendChild(p); }
  if (o.lines) {
    const ul = document.createElement('ul');
    o.lines.forEach((l) => { const li = document.createElement('li'); li.className = l.ok ? 'f-ok' : 'f-bad'; li.textContent = l.text; if (l.why) { const w = document.createElement('span'); w.className = 'why'; w.textContent = l.why; li.appendChild(w); } ul.appendChild(li); });
    body.appendChild(ul);
  }
  if (o.pre) { const pre = document.createElement('pre'); pre.textContent = o.pre; body.appendChild(pre); }
  card.append(num, body);
  $('steps').appendChild(card);
  card.scrollIntoView({ block: 'nearest' });
  return card;
}

/** Step-through mode: show a Next button and wait for it. */
function waitForNext(label) {
  return new Promise((resolve) => {
    const b = $('next');
    b.textContent = label; b.hidden = false;
    setStatus('Stepping through: press Next.');
    b.onclick = () => { b.hidden = true; b.onclick = null; resolve(); };
  });
}

/** The five steps of the loop, shown as they happen. In step-through mode the run waits here for the person to press Next. */
async function showStep(e, ctx) {
  if (e.step === 1) {
    const h = document.createElement('h3'); h.textContent = 'Attempt ' + e.attempt + ' of 2'; $('steps').appendChild(h);
    const sent = ctx.schemaSent(e.attempt);
    addStep(1, e.attempt === 1 ? 'Send the prompt and the schema' : 'Ask again, with the errors', 'wait', {
      sub: e.attempt === 1 ? 'Rules, the page text (' + ctx.doc.text.length + ' characters), ' + (sent ? 'and the schema, sent to the API' : 'and the schema in words only: the API is not told') : 'Same request, plus the bad reply and the errors (' + e.messages.length + ' messages)'
    });
  } else if (e.step === 2) {
    addStep(2, 'Parse the reply as JSON', e.ok ? 'ok' : 'bad', { sub: e.ok ? 'It parses.' : e.error, pre: e.text });
    if (ctx.stepMode && e.ok) await waitForNext('Next: validate each field');
    else if (ctx.stepMode) await waitForNext('Next: send the error message back');
  } else if (e.step === 3) {
    const bad = e.fields.filter((f) => !f.ok);
    addStep(3, 'Validate each field', e.valid ? 'ok' : 'bad', {
      sub: e.valid ? 'All ' + e.fields.length + ' fields match the schema.' : bad.length + ' of ' + e.fields.length + ' fields do not match.',
      lines: e.fields.map((f) => ({ text: f.field, ok: f.ok, why: f.errors.map((x) => x.replace(/^\$\.[a-z_]+/, '').trim()).join('; ') }))
    });
    if (ctx.stepMode && !e.valid && ctx.attempt < 2) await waitForNext('Next: send the error message back');
  } else if (e.step === 4) {
    addStep(4, 'Send the error message back', 'bad', { sub: 'The model gets its own bad reply and this:', pre: e.message });
    if (ctx.stepMode) await waitForNext('Next: ask again');
  } else if (e.step === 5) {
    addStep(5, 'Still failing after ' + e.attempts + ' tries: hand the case to a person', 'bad', { sub: 'No more retries. The reply is below, to correct by hand.' });
  }
}

function renderValue(v) {
  $('summary').textContent = v.summary;
  listInto($('points'), v.key_points);
  $('tags').textContent = '';
  v.tags.forEach((t) => { const s = document.createElement('span'); s.textContent = t; $('tags').appendChild(s); });
  $('meta').textContent = 'Tone: ' + v.tone + ' · about ' + v.reading_minutes + ' min to read';
}

/** Step 5 of the loop: after the retry fails too, a person takes over. They correct the last reply, with the same checks running as they type. */
let failure = null;
function showHandoff(run, model, doc) {
  failure = { run, model, doc };
  const last = run.attempts[run.attempts.length - 1].text;
  let text = last;
  try { text = JSON.stringify(JSON.parse(last), null, 2); } catch (e) { /* not JSON at all: show it as it came */ }
  $('fix').value = text;
  $('reportMsg').textContent = '';
  $('handoff').hidden = false;
  checkFix();
}

function checkFix() {
  const c = B.check($('fix').value);
  const ul = $('fixErrors');
  ul.textContent = '';
  if (!c.errors.length) { const li = document.createElement('li'); li.className = 'ok'; li.textContent = 'Valid. This matches the schema.'; ul.appendChild(li); } else listInto(ul, c.errors);
  $('useFix').disabled = !!c.errors.length;
}

function useFix() {
  const c = B.check($('fix').value);
  if (c.errors.length) return;
  $('handoff').hidden = true;
  $('result').hidden = false;
  $('badge').className = 'badge retry';
  $('badge').textContent = 'Fixed by a person';
  renderValue(c.value);
  setStatus('Done: a person corrected the reply.');
}

async function copyReport() {
  if (!failure) return;
  try { await navigator.clipboard.writeText(B.report(failure)); $('reportMsg').textContent = 'Report copied. It has the replies and errors, not the page text.'; } catch (e) { $('reportMsg').textContent = 'Could not copy. Select the reply above and copy it by hand.'; }
}

function showResult(run, model) {
  $('result').hidden = false;
  const badge = $('badge');
  if (run.ok) {
    badge.className = 'badge ' + (run.retried ? 'retry' : 'ok');
    badge.textContent = run.retried ? 'Fixed on the retry' : 'Valid on the first try';
    renderValue(run.value);
  } else {
    badge.className = 'badge bad';
    badge.textContent = 'Still invalid after one retry';
    $('summary').textContent = 'No brief this time. The last reply broke the schema:';
    listInto($('points'), run.attempts[run.attempts.length - 1].errors);
    $('tags').textContent = ''; $('meta').textContent = '';
  }
  const t = run.attempts.reduce((a, x) => ({ ms: a.ms + x.totalMs, i: a.i + x.usage.input, o: a.o + x.usage.output + x.usage.thoughts }), { ms: 0, i: 0, o: 0 });
  const first = run.attempts[0];
  $('stats').textContent = model + ' · first token ' + Math.round(first.ttftMs) + ' ms · total ' + Math.round(t.ms) + ' ms · ' + t.i + ' tokens in, ' + t.o + ' out · ' + run.attempts.map((a) => a.chunks).join('+') + ' chunks · ' + run.attempts.length + ' call' + (run.attempts.length > 1 ? 's' : '');
}

async function brief() {
  if (busy) return;
  const s = await settings();
  if (!s.apiKey) { setStatus('Paste your Gemini API key first.', true); return; }
  const model = $('model').value || s.model;
  if (!model) { setStatus('Pick a model (press Refresh).', true); return; }
  busy = true; $('brief').disabled = true; reset();
  let chunks = 0;
  const breaks = (attempt) => s.demoBreakAll || (s.demoBreak && attempt === 1);
  try {
    setStatus('Reading the page…');
    const doc = await readPage();
    $('where').textContent = doc.title || doc.url;
    setStatus('Waiting for ' + model + '…');
    $('live').hidden = false;
    const run = await B.runBrief({
      doc,
      onAttempt: (n) => {
        chunks = 0;
        $('raw').textContent = '';
        if (n === 2) {
          $('liveTitle').textContent = 'Retrying with the error message';
          setStatus('The first reply broke the schema. Asking once more with the errors…');
        } else $('liveTitle').textContent = 'Reply, as it arrives';
      },
      onStep: (e) => showStep(e, { doc, attempt: e.attempt, stepMode: s.stepMode, schemaSent: (a) => !breaks(a) && !s.promptOnly }),
      generate: (messages, info) => {
        const breakIt = breaks(info.attempt);
        // To break the retry too, the demo asks the model, in the retry message itself, not to fix its mistakes.
        const sent = s.demoBreakAll && info.attempt > 1 ? messages.map((m, k) => (k === messages.length - 1 ? { ...m, text: m.text + BREAK_RETRY_NOTE } : m)) : messages;
        return G.streamGenerate({
          model, apiKey: s.apiKey, messages: sent, system: breakIt ? info.system + BREAK_NOTE : info.system,
          schema: breakIt || s.promptOnly ? null : GEMINI_SCHEMA,
          onText: (_piece, all) => { chunks++; $('raw').textContent = all; $('raw').scrollTop = $('raw').scrollHeight; setStatus('Streaming… ' + chunks + ' chunk' + (chunks > 1 ? 's' : '') + ' so far'); }
        });
      }
    });
    setStatus(run.ok ? 'Done.' : 'Done, but the reply never matched the schema. A person needs to look at it.', !run.ok);
    showResult(run, model);
    if (!run.ok) showHandoff(run, model, doc);
  } catch (e) {
    setStatus(explain(e), true);
  } finally {
    busy = false; $('brief').disabled = false;
  }
}

$('saveKey').addEventListener('click', async () => {
  await chrome.storage.local.set({ apiKey: $('key').value.trim() });
  $('key').value = '';
  $('key').placeholder = 'Saved. Paste a new one to replace it.';
  refreshModels();
});
$('reload').addEventListener('click', refreshModels);
$('model').addEventListener('change', () => chrome.storage.local.set({ model: $('model').value }));
$('demoBreak').addEventListener('change', () => chrome.storage.local.set({ demoBreak: $('demoBreak').checked }));
$('demoBreakAll').addEventListener('change', () => chrome.storage.local.set({ demoBreakAll: $('demoBreakAll').checked }));
$('stepMode').addEventListener('change', () => chrome.storage.local.set({ stepMode: $('stepMode').checked }));
$('promptOnly').addEventListener('change', () => chrome.storage.local.set({ promptOnly: $('promptOnly').checked }));
$('brief').addEventListener('click', brief);
$('fix').addEventListener('input', checkFix);
$('useFix').addEventListener('click', useFix);
$('copyReport').addEventListener('click', copyReport);

(async () => {
  const s = await settings();
  $('demoBreak').checked = s.demoBreak;
  $('demoBreakAll').checked = s.demoBreakAll;
  $('stepMode').checked = s.stepMode;
  $('promptOnly').checked = s.promptOnly;
  if (s.apiKey) $('key').placeholder = 'Saved. Paste a new one to replace it.';
  fillModels([], s.model);
  if (s.apiKey) refreshModels();
})();
