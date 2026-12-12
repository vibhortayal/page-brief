/* An OpenAI-compatible chat API, used for Meta's Muse Spark (https://api.meta.ai/v1, Bearer key). Same result shape as lib/gemini.js.
   Streaming replies are server-sent events whose chunks carry choices[0].delta.content; with include_usage the last chunk has token counts. */
(function (root) {
  'use strict';
  var G = typeof require === 'function' && typeof module !== 'undefined' ? require('./gemini.js') : root.PageBriefGemini;

  var BASE = 'https://api.meta.ai/v1';

  function ApiError(message, status, retryDelayMs) {
    var e = new Error(message);
    e.name = 'ApiError';
    e.status = status;
    e.retryDelayMs = retryDelayMs || 0;
    return e;
  }

  /** messages: [{ role: 'user' | 'model', text }]. schema: a JSON Schema object (sent as response_format), or null for free text. */
  function buildRequest(opts) {
    var msgs = [];
    if (opts.system) msgs.push({ role: 'system', content: opts.system });
    opts.messages.forEach(function (m) { msgs.push({ role: m.role === 'model' ? 'assistant' : m.role, content: m.text }); });
    var body = { model: opts.model, messages: msgs, stream: true, stream_options: { include_usage: true }, temperature: opts.temperature == null ? 0.2 : opts.temperature };
    if (opts.schema) body.response_format = { type: 'json_schema', json_schema: { name: 'page_brief', strict: true, schema: opts.schema } };
    return {
      url: (opts.base || BASE) + '/chat/completions',
      init: { method: 'POST', headers: { 'content-type': 'application/json', accept: 'text/event-stream', authorization: 'Bearer ' + opts.apiKey }, body: JSON.stringify(body) }
    };
  }

  async function errorFrom(res) {
    var text = await res.text().catch(function () { return ''; });
    var message = 'HTTP ' + res.status;
    try {
      var j = JSON.parse(text);
      var err = j.error || j;
      message = typeof err === 'string' ? err : (err.message || message);
    } catch (e) { if (text) message += ': ' + text.slice(0, 200); }
    var retry = 0;
    var ra = res.headers && res.headers.get && res.headers.get('retry-after');
    if (ra && !isNaN(Number(ra))) retry = Number(ra) * 1000;
    return ApiError(message, res.status, retry);
  }

  /** Streams one reply. Returns { text, usage, ttftMs, totalMs }. Reasoning text, if the model sends it, is not part of the reply. */
  async function streamGenerate(opts) {
    var fetchFn = opts.fetchFn || fetch;
    var now = opts.now || function () { return Date.now(); };
    var req = buildRequest(opts);
    if (opts.signal) req.init.signal = opts.signal;
    var t0 = now();
    var res = await fetchFn(req.url, req.init);
    if (!res.ok) throw await errorFrom(res);
    var text = '', usage = null, ttft = null, chunks = 0;
    for await (var ev of G.sseEvents(res.body)) {
      if (ev.error) throw ApiError(typeof ev.error === 'string' ? ev.error : (ev.error.message || 'stream error'), ev.error.code || 0, 0);
      var choice = ev.choices && ev.choices[0];
      var piece = (choice && choice.delta && choice.delta.content) || '';
      if (piece) {
        if (ttft == null) ttft = now() - t0;
        chunks++;
        text += piece;
        if (opts.onText) opts.onText(piece, text);
      }
      if (ev.usage) usage = ev.usage;
    }
    var u = usage || {};
    var thoughts = (u.completion_tokens_details && u.completion_tokens_details.reasoning_tokens) || 0;
    return { text: text, chunks: chunks, ttftMs: ttft == null ? now() - t0 : ttft, totalMs: now() - t0, usage: { input: u.prompt_tokens || 0, output: Math.max(0, (u.completion_tokens || 0) - thoughts), thoughts: thoughts } };
  }

  /** Models this key can call, as [{ id, label }]. */
  async function listModels(opts) {
    var fetchFn = opts.fetchFn || fetch;
    var res = await fetchFn((opts.base || BASE) + '/models', { headers: { authorization: 'Bearer ' + opts.apiKey } });
    if (!res.ok) throw await errorFrom(res);
    var j = await res.json();
    return (j.data || j.models || []).map(function (m) { var id = m.id || m.name; return { id: id, label: m.name || id }; });
  }

  var api = { buildRequest: buildRequest, streamGenerate: streamGenerate, listModels: listModels, ApiError: ApiError, BASE: BASE };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.PageBriefOpenAI = api;
})(typeof self !== 'undefined' ? self : this);
