/* Run the baseline task set on two Gemini models and write the results table.
   Usage:  node bench/run.js [--models a,b] [--limit N] [--pace ms]
   The key is read from GEMINI_API_KEY in the environment or in the .env file (see bench/key.js). Nothing is sent but the task texts in bench/tasks.js. */
'use strict';
const fs = require('fs');
const path = require('path');
const G = require('../lib/gemini.js');
const O = require('../lib/ollama.js');
const B = require('../lib/brief.js');
const S = require('../lib/schema.js');
const { TASKS } = require('./tasks.js');
const { score } = require('./score.js');
const R = require('./report.js');

const GEMINI_SCHEMA = S.toGeminiSchema(S.BRIEF_SCHEMA);
const realSleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** At most one call per `gap` ms: the free tier allows about 15 a minute. */
function makeLimiter(gap, sleep, now) {
  let next = 0;
  return async () => {
    const wait = next - now();
    if (wait > 0) await sleep(wait);
    next = Math.max(now(), next) + gap;
  };
}

const isDaily = (e) => /per day|perday|daily/i.test(e.message || '') || /limit:\s*0/.test(e.message || '');

/** One streaming call that waits out a rate limit (HTTP 429) or a busy server (5xx) and tries again; a daily limit is fatal. */
async function callWithBackoff(call, { sleep, maxWaits = 6, counter }) {
  for (let w = 0; ; w++) {
    try { return await call(); } catch (e) {
      const busy = [500, 502, 503, 504].includes(e.status); // "high demand": Google asks you to try again shortly
      if (e.status !== 429 && !busy) throw e;
      if (e.status === 429 && isDaily(e)) { e.fatal = true; throw e; }
      if (w >= maxWaits) throw e;
      counter.waits++;
      await sleep(busy ? Math.min(40000, 5000 * 2 ** w) : (e.retryDelayMs || 20000) + 1000);
    }
  }
}

/** 'ollama:name' runs on Ollama; anything else is a Gemini model id. */
const providerOf = (m) => (m.startsWith('ollama:') ? 'ollama' : 'gemini');
const bareId = (m) => m.replace(/^ollama:/, '');

async function runTask({ task, model, mode = 'schema', apiKey, fetchFn, limiter, sleep, now }) {
  const counter = { waits: 0 };
  const doc = { title: task.title, url: 'https://bench.example/' + task.id, text: task.text };
  const rec = { task: task.id, kind: task.kind, model, mode };
  try {
    const run = await B.runBrief({
      doc,
      generate: async (messages, info) => {
        await limiter();
        const useSchema = mode === 'schema';
        const call = providerOf(model) === 'ollama'
          ? () => O.streamGenerate({ fetchFn, now, model: bareId(model), apiKey: apiKey.ollama, messages, system: info.system, schema: useSchema ? S.BRIEF_SCHEMA : null })
          : () => G.streamGenerate({ fetchFn, now, model, apiKey: apiKey.gemini, messages, system: info.system, schema: useSchema ? GEMINI_SCHEMA : null });
        return callWithBackoff(call, { sleep, counter });
      }
    });
    const verdict = score(task, run.value);
    const sum = (f) => run.attempts.reduce((a, x) => a + f(x), 0);
    Object.assign(rec, {
      ok: run.ok, validFirst: run.validFirst, validFinal: run.validFinal, retried: run.retried,
      success: run.ok && verdict.ok, scoreReasons: verdict.reasons,
      ttftMs: run.attempts[0].ttftMs, totalMs: sum((x) => x.totalMs),
      usage: { input: sum((x) => x.usage.input), output: sum((x) => x.usage.output), thoughts: sum((x) => x.usage.thoughts) },
      rateLimitWaits: counter.waits, attempts: run.attempts
    });
  } catch (e) {
    Object.assign(rec, { error: e.message, status: e.status || null, fatal: !!e.fatal, rateLimitWaits: counter.waits });
  }
  return rec;
}

/** modes: 'schema' sends the schema to the API (responseSchema); 'prompt' only describes it in the prompt. */
async function runAll({ tasks, models, modes = ['schema'], apiKey, fetchFn, paceMs = 4500, sleep = realSleep, now = () => Date.now(), onResult }) {
  const limiter = makeLimiter(paceMs, sleep, now);
  const results = [];
  for (const model of models) {
    let stop = false;
    for (const mode of modes) {
      for (const task of tasks) {
        const rec = await runTask({ task, model, mode, apiKey, fetchFn, limiter, sleep, now });
        results.push(rec);
        if (onResult) onResult(rec);
        if (rec.fatal) { stop = true; break; } // a daily limit: more calls on this model cannot work today
      }
      if (stop) break;
    }
  }
  return results;
}

const KEYS = require('./key.js');

function arg(name, fallback) {
  const i = process.argv.indexOf('--' + name);
  return i > 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}

function markdown({ results, prices, models, when, paceMs }) {
  const failed = results.filter((r) => r.error || !r.success);
  const lines = [
    '# Results', '',
    'Page Brief benchmark, run on ' + when + '. ' + TASKS.length + ' tasks per row, temperature 0.2. Every reply is validated against the schema; a failed reply gets one retry with the validation error.', '',
    R.table(R.summarize(results, prices)), '',
    '- **Schema-enforced**: the schema is sent to the API (`responseSchema`) and also described in the prompt. **Prompt only**: the schema is only described in the prompt, so the model can break it; this row shows what validating and retrying are worth.',
    '- **Success**: the reply is valid JSON in the schema (after at most one retry) and passes the task\'s automatic content check (`bench/score.js`).',
    '- **Valid JSON, first try / after retry**: the schema check alone, before and after the single retry. "Retries (rescued)": how many replies needed the retry, and how many of those the retry fixed.',
    '- **Latency**: median time to the first streamed token of the first call, and median total time for the task (all calls).',
    '- **Cost**: tokens times the paid-tier list prices in `bench/prices.json`. The Gemini runs used the free tier, so the money actually paid was $0. Thinking tokens count as output. Ollama Cloud is billed by plan, not by token, so its cost shows as n/a.',
    '- Calls were paced at one every ' + paceMs + ' ms to stay under the free-tier rate limit; waiting for a rate limit is not counted in latency.', ''
  ];
  if (failed.length) {
    lines.push('## Tasks that did not succeed', '');
    failed.forEach((r) => lines.push('- `' + r.model + '` · ' + (r.mode === 'prompt' ? 'prompt only' : 'schema-enforced') + ' · `' + r.task + '`: ' + (r.error ? 'could not run: ' + r.error : (r.ok ? '' : 'invalid after retry: ' + r.attempts[r.attempts.length - 1].errors.join('; ')) + (r.scoreReasons && r.scoreReasons.length ? ' ' + r.scoreReasons.join('; ') : ''))));
    lines.push('');
  }
  lines.push('Models: ' + models.map((m) => '`' + m + '`').join(', ') + '. Raw replies: `bench/results/raw-*.json`.', '');
  return lines.join('\n');
}

async function main() {
  const root = path.join(__dirname, '..');
  const models = arg('models', '') ? arg('models', '').split(',') : JSON.parse(fs.readFileSync(path.join(__dirname, 'models.json'), 'utf8')).models;
  const prices = JSON.parse(fs.readFileSync(path.join(__dirname, 'prices.json'), 'utf8'));
  const limit = Number(arg('limit', TASKS.length));
  const paceMs = Number(arg('pace', 4500));
  const modes = arg('modes', 'schema,prompt').split(',');
  const apiKey = { gemini: KEYS.readKey(root), ollama: KEYS.readOllamaKey(root) };
  const need = new Set(models.map(providerOf));
  if (need.has('gemini') && !apiKey.gemini) { console.error('No Gemini key. Put GEMINI_API_KEY=... in the .env file in the project folder'); process.exit(2); }
  if (need.has('ollama') && !apiKey.ollama) { console.error('No Ollama key. Put OLLAMA_API_KEY=... in the .env file in the project folder'); process.exit(2); }
  const available = { gemini: need.has('gemini') ? (await G.listModels({ apiKey: apiKey.gemini })).map((m) => m.id) : [], ollama: need.has('ollama') ? (await O.listModels({ apiKey: apiKey.ollama })).map((m) => m.id) : [] };
  // The cloud may list a model as "name:cloud"; use whichever form the account has.
  const resolved = models.map((m) => {
    const list = available[providerOf(m)], id = bareId(m);
    if (list.includes(id)) return m;
    if (list.includes(id + ':cloud')) return (providerOf(m) === 'ollama' ? 'ollama:' : '') + id + ':cloud';
    return null;
  });
  const missing = models.filter((m, i) => !resolved[i]);
  if (missing.length) { console.error('Not available with your key: ' + missing.join(', ') + '\n' + Object.entries(available).filter(([, l]) => l.length).map(([p, l]) => p + ' can call:\n  ' + l.join('\n  ')).join('\n')); process.exit(3); }
  models.splice(0, models.length, ...resolved);
  const tasks = TASKS.slice(0, limit);
  console.log('Running ' + tasks.length + ' tasks on ' + models.join(' and ') + ', ' + modes.join(' and ') + ' mode (about ' + Math.ceil(tasks.length * models.length * modes.length * 1.1 * paceMs / 60000) + ' min)');
  const results = await runAll({ tasks, models, modes, apiKey, fetchFn: fetch, paceMs, onResult: (r) => console.log((r.success ? 'ok   ' : 'FAIL ') + r.model + ' [' + r.mode + '] ' + r.task + (r.error ? ' ' + r.error : r.retried ? ' (retried)' : '')) });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const dir = path.join(__dirname, 'results');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'raw-' + stamp + '.json'), JSON.stringify({ when: new Date().toISOString(), models, modes, paceMs, results }, null, 1));
  const md = markdown({ results, prices, models, when: new Date().toISOString().slice(0, 10), paceMs });
  fs.writeFileSync(path.join(dir, 'RESULTS.md'), md);
  console.log('\n' + R.table(R.summarize(results, prices)) + '\n\nWritten to bench/results/RESULTS.md');
}

module.exports = { runAll, runTask, makeLimiter, callWithBackoff, markdown };
if (require.main === module) main().catch((e) => { console.error(e.message); process.exit(1); });
