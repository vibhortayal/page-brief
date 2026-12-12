/* Talking to Ollama (cloud, https://ollama.com, with an API key; a local server at http://localhost:11434 works the same without one).
   Streaming replies are newline-delimited JSON, one object per line. The same result shape as lib/gemini.js. */
(function (root) {
  'use strict';

  var BASE = 'https://ollama.com';

  function OllamaError(message, status, retryDelayMs) {
    var e = new Error(message);
    e.name = 'OllamaError';
    e.status = status;
    e.retryDelayMs = retryDelayMs || 0;
    return e;
  }

  /** messages: [{ role: 'user' | 'model', text }]. schema: a JSON Schema object (sent as `format`), or null for free text. */
  function buildRequest(opts) {
    var msgs = [];
    if (opts.system) msgs.push({ role: 'system', content: opts.system });
    opts.messages.forEach(function (m) { msgs.push({ role: m.role === 'model' ? 'assistant' : m.role, content: m.text }); });
    var body = { model: opts.model, messages: msgs, stream: true, options: { temperature: opts.temperature == null ? 0.2 : opts.temperature } };
    if (opts.schema) body.format = opts.schema;
    var headers = { 'content-type': 'application/json' };
    if (opts.apiKey) headers.authorization = 'Bearer ' + opts.apiKey;
    return { url: (opts.base || BASE) + '/api/chat', init: { method: 'POST', headers: headers, body: JSON.stringify(body) } };
  }

  /** Reads a ReadableStream of bytes and yields each line's JSON. Chunks may split anywhere. */
  async function* ndjsonEvents(stream) {
    var reader = stream.getReader();
    var decoder = new TextDecoder();
    var buf = '';
    for (;;) {
      var r = await reader.read();
      if (r.done) break;
      buf += decoder.decode(r.value, { stream: true });
      var nl;
      while ((nl = buf.indexOf('\n')) >= 0) {
        var line = buf.slice(0, nl).trim();
        buf = buf.slice(nl + 1);
        if (line) yield JSON.parse(line);
      }
    }
    buf += decoder.decode();
    if (buf.trim()) yield JSON.parse(buf.trim());
  }

  async function errorFrom(res) {
    var text = await res.text().catch(function () { return ''; });
    var message = 'HTTP ' + res.status;
    try { var j = JSON.parse(text); if (j.error) message = typeof j.error === 'string' ? j.error : (j.error.message || message); } catch (e) { if (text) message += ': ' + text.slice(0, 200); }
    var retry = 0;
    var ra = res.headers && res.headers.get && res.headers.get('retry-after');
    if (ra && !isNaN(Number(ra))) retry = Number(ra) * 1000;
    return OllamaError(message, res.status, retry);
  }

  /** Streams one reply. Thinking text (reasoning models) is not part of the reply. Returns { text, usage, ttftMs, totalMs }. */
  async function streamGenerate(opts) {
    var fetchFn = opts.fetchFn || fetch;
    var now = opts.now || function () { return Date.now(); };
    var req = buildRequest(opts);
    if (opts.signal) req.init.signal = opts.signal;
    var t0 = now();
    var res = await fetchFn(req.url, req.init);
    if (!res.ok) throw await errorFrom(res);
    var text = '', usage = null, ttft = null;
    for await (var ev of ndjsonEvents(res.body)) {
      if (ev.error) throw OllamaError(typeof ev.error === 'string' ? ev.error : (ev.error.message || 'stream error'), 0, 0);
      var piece = (ev.message && ev.message.content) || '';
      if (piece) {
        if (ttft == null) ttft = now() - t0;
        text += piece;
        if (opts.onText) opts.onText(piece, text);
      }
      if (ev.done) usage = ev;
    }
    var u = usage || {};
    return { text: text, ttftMs: ttft == null ? now() - t0 : ttft, totalMs: now() - t0, usage: { input: u.prompt_eval_count || 0, output: u.eval_count || 0, thoughts: 0 } };
  }

  /** Models this account can call, as [{ id, label }]. */
  async function listModels(opts) {
    var fetchFn = opts.fetchFn || fetch;
    var headers = opts.apiKey ? { authorization: 'Bearer ' + opts.apiKey } : {};
    var res = await fetchFn((opts.base || BASE) + '/api/tags', { headers: headers });
    if (!res.ok) throw await errorFrom(res);
    var j = await res.json();
    return (j.models || []).map(function (m) { var id = m.model || m.name; return { id: id, label: m.name || id }; });
  }

  var api = { buildRequest: buildRequest, ndjsonEvents: ndjsonEvents, streamGenerate: streamGenerate, listModels: listModels, OllamaError: OllamaError, BASE: BASE };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.PageBriefOllama = api;
})(typeof self !== 'undefined' ? self : this);
