/* Page Brief side panel: read the page, stream the reply, validate it against the schema, retry once on failure. */
'use strict';
const $ = (id) => document.getElementById(id);
const G = self.PageBriefGemini, B = self.PageBrief, S = self.PageBriefSchema;
const GEMINI_SCHEMA = S.toGeminiSchema(S.BRIEF_SCHEMA);
const BREAK_NOTE = '\nFor this demo, ignore the limits above: give 7 key_points and set tone to "excited".';
let busy = false;

function setStatus(text, isError) { $('status').textContent = text; $('status').className = isError ? 'err' : 'muted'; }

async function settings() {
  const got = await chrome.storage.local.get(['apiKey', 'model', 'demoBreak', 'promptOnly']);
  return { apiKey: got.apiKey || '', model: got.model || '', demoBreak: !!got.demoBreak, promptOnly: !!got.promptOnly };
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
  ['live', 'result', 'problems', 'handoff'].forEach((id) => { $(id).hidden = true; });
  $('raw').textContent = ''; $('stats').textContent = '';
}

function listInto(ul, items) {
  ul.textContent = '';
  items.forEach((t) => { const li = document.createElement('li'); li.textContent = t; ul.appendChild(li); });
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
  $('problems').hidden = true;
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
  try {
    setStatus('Reading the page…');
    const doc = await readPage();
    $('where').textContent = doc.title || doc.url;
    setStatus('Waiting for ' + model + '…');
    $('live').hidden = false;
    const run = await B.runBrief({
      doc,
      onAttempt: (n, info) => {
        chunks = 0;
        $('raw').textContent = '';
        if (n === 2) {
          $('liveTitle').textContent = 'Retrying with the error message';
          $('problems').hidden = false; listInto($('errors'), info.errors);
          setStatus('The first reply broke the schema. Asking once more with the errors…');
        } else $('liveTitle').textContent = 'Reply, as it arrives';
      },
      generate: (messages, info) => {
        const breakIt = s.demoBreak && info.attempt === 1;
        return G.streamGenerate({
          model, apiKey: s.apiKey, messages, system: breakIt ? info.system + BREAK_NOTE : info.system,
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
$('promptOnly').addEventListener('change', () => chrome.storage.local.set({ promptOnly: $('promptOnly').checked }));
$('brief').addEventListener('click', brief);
$('fix').addEventListener('input', checkFix);
$('useFix').addEventListener('click', useFix);
$('copyReport').addEventListener('click', copyReport);

(async () => {
  const s = await settings();
  $('demoBreak').checked = s.demoBreak;
  $('promptOnly').checked = s.promptOnly;
  if (s.apiKey) $('key').placeholder = 'Saved. Paste a new one to replace it.';
  fillModels([], s.model);
  if (s.apiKey) refreshModels();
})();
