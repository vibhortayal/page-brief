/* Turn raw per-task results into the table: success, valid-JSON rate, latency and cost. Pure functions, unit tested. */
'use strict';

const median = (xs) => {
  if (!xs.length) return null;
  const s = xs.slice().sort((a, b) => a - b), m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const mean = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
const pct = (n, d) => (d ? Math.round((n / d) * 1000) / 10 + '%' : 'n/a');
const ms = (x) => (x == null ? 'n/a' : Math.round(x) + ' ms');
const usd = (x) => (x == null ? 'n/a' : '$' + (x < 0.01 ? x.toFixed(4) : x.toFixed(3)));

/** prices: { id: { input, output } } per million tokens. Thinking tokens are billed as output. */
function costOf(result, price) {
  if (!price) return null;
  const u = result.usage || { input: 0, output: 0, thoughts: 0 };
  return (u.input * price.input + (u.output + u.thoughts) * price.output) / 1e6;
}

const modeName = (m) => (m === 'prompt' ? 'prompt only' : 'schema-enforced');

function summarize(results, prices) {
  const groups = [...new Set(results.map((r) => r.model + '|' + (r.mode || 'schema')))];
  return groups.map((g) => {
    const [model, mode] = g.split('|');
    const mine = results.filter((r) => r.model === model && (r.mode || 'schema') === mode);
    const rs = mine.filter((r) => !r.error);
    const errors = mine.length - rs.length;
    const costs = rs.map((r) => costOf(r, prices[model]));
    const priced = costs.every((c) => c != null);
    return {
      model, mode, label: '`' + model + '` · ' + modeName(mode), tasks: rs.length, errors,
      success: rs.filter((r) => r.success).length,
      validFirst: rs.filter((r) => r.validFirst).length,
      validFinal: rs.filter((r) => r.validFinal).length,
      retried: rs.filter((r) => r.retried).length,
      rescued: rs.filter((r) => r.retried && r.validFinal).length,
      medianTtft: median(rs.map((r) => r.ttftMs)),
      medianTotal: median(rs.map((r) => r.totalMs)),
      avgIn: mean(rs.map((r) => r.usage.input)),
      avgOut: mean(rs.map((r) => r.usage.output + r.usage.thoughts)),
      cost100: priced && rs.length ? (costs.reduce((a, b) => a + b, 0) / rs.length) * 100 : null,
      // What was really paid for this row: nothing on the Gemini free tier, the token cost for a paid model, unknown without a price.
      paid: prices[model] && prices[model].free ? 0 : (priced && rs.length ? costs.reduce((a, b) => a + b, 0) : null),
      free: !!(prices[model] && prices[model].free)
    };
  });
}

function table(summary) {
  const head = '| Model | Tasks | Success | Valid JSON, first try | Valid JSON, after retry | Retries (rescued) | Median first token | Median total | Tokens in / out (avg) | Cost per 100 tasks, at list prices | Really paid for this row |';
  const sep = '|---|---|---|---|---|---|---|---|---|---|---|';
  const rows = summary.map((s) => '| ' + s.label + ' | ' + s.tasks + (s.errors ? ' (+' + s.errors + ' failed to run)' : '') + ' | ' + pct(s.success, s.tasks) + ' | ' + pct(s.validFirst, s.tasks) + ' | ' + pct(s.validFinal, s.tasks) + ' | ' + s.retried + ' (' + s.rescued + ') | ' + ms(s.medianTtft) + ' | ' + ms(s.medianTotal) + ' | ' + (s.avgIn == null ? 'n/a' : Math.round(s.avgIn)) + ' / ' + (s.avgOut == null ? 'n/a' : Math.round(s.avgOut)) + ' | ' + usd(s.cost100) + ' | ' + (s.free ? '$0 (free tier)' : usd(s.paid)) + ' |');
  return [head, sep, ...rows].join('\n');
}

module.exports = { median, mean, costOf, summarize, table, modeName };
