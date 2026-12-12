/* Talking to the Gemini API: build the request, read the streaming (server-sent events) reply, list models.
   The API key goes in the x-goog-api-key header, never in the address, so it cannot end up in a log or a history entry. */
(function (root) {
  'use strict';

  var BASE = 'https://generativelanguage.googleapis.com/v1beta';

  function GeminiError(message, status, retryDelayMs) {
    var e = new Error(message);
    e.name = 'GeminiError';
    e.status = status;
    e.retryDelayMs = retryDelayMs || 0;
    return e;
  }

  /** messages: [{ role: 'user' | 'model', text }]. schema: a Gemini responseSchema, or null for free text. */
  function buildRequest(opts) {
    var body = {
      contents: opts.messages.map(function (m) { return { role: m.role, parts: [{ text: m.text }] }; }),
      generationConfig: { temperature: opts.temperature == null ? 0.2 : opts.temperature }
    };
    if (opts.system) body.systemInstruction = { parts: [{ text: opts.system }] };
    if (opts.schema) {
      body.generationConfig.responseMimeType = 'application/json';
      body.generationConfig.responseSchema = opts.schema;
    }
    return {
      url: BASE + '/models/' + encodeURIComponent(opts.model) + ':streamGenerateContent?alt=sse',
      init: { method: 'POST', headers: { 'content-type': 'application/json', 'x-goog-api-key': opts.apiKey }, body: JSON.stringify(body) }
    };
  }

  /** Reads a ReadableStream of bytes and yields each server-sent event's JSON. Chunks may split anywhere. */
  async function* sseEvents(stream) {
    var reader = stream.getReader();
    var decoder = new TextDecoder();
    var buf = '';
    var emit = function (block) {
      var data = block.split(/\r?\n/).filter(function (l) { return l.indexOf('data:') === 0; }).map(function (l) { return l.slice(5).replace(/^ /, ''); }).join('\n');
      if (!data || data === '[DONE]') return null;
      return JSON.parse(data);
    };
    for (;;) {
      var r = await reader.read();
      if (r.done) break;
      buf += decoder.decode(r.value, { stream: true });
      var m;
      while ((m = /\r?\n\r?\n/.exec(buf))) {
        var block = buf.slice(0, m.index);
        buf = buf.slice(m.index + m[0].length);
        var ev = emit(block);
        if (ev) yield ev;
      }
    }
    buf += decoder.decode();
    if (buf.trim()) { var last = emit(buf); if (last) yield last; }
  }

  function textOf(ev) {
    var c = ev.candidates && ev.candidates[0];
    var parts = (c && c.content && c.content.parts) || [];
    return parts.filter(function (p) { return !p.thought; }).map(function (p) { return p.text || ''; }).join('');
  }

  async function errorFrom(res) {
    var text = await res.text().catch(function () { return ''; });
    var message = 'HTTP ' + res.status, retry = 0;
    try {
      var j = JSON.parse(text);
      if (j.error && j.error.message) message = j.error.message;
      var details = (j.error && j.error.details) || [];
      details.forEach(function (d) { if (d.retryDelay) retry = Math.round(parseFloat(d.retryDelay) * 1000); });
    } catch (e) { if (text) message += ': ' + text.slice(0, 200); }
    return GeminiError(message, res.status, retry);
  }

  /** Streams one reply. onText(chunk) is called as text arrives. Returns { text, usage, ttftMs, totalMs }. */
  async function streamGenerate(opts) {
    var fetchFn = opts.fetchFn || fetch;
    var now = opts.now || function () { return Date.now(); };
    var req = buildRequest(opts);
    if (opts.signal) req.init.signal = opts.signal;
    var t0 = now();
    var res = await fetchFn(req.url, req.init);
    if (!res.ok) throw await errorFrom(res);
    var text = '', usage = null, ttft = null, chunks = 0;
    for await (var ev of sseEvents(res.body)) {
      if (ev.error) throw GeminiError(ev.error.message || 'stream error', ev.error.code || 0, 0);
      var piece = textOf(ev);
      if (piece) {
        if (ttft == null) ttft = now() - t0;
        chunks++;
        text += piece;
        if (opts.onText) opts.onText(piece, text);
      }
      if (ev.usageMetadata) usage = ev.usageMetadata;
    }
    var u = usage || {};
    return {
      text: text,
      chunks: chunks,
      ttftMs: ttft == null ? now() - t0 : ttft,
      totalMs: now() - t0,
      usage: { input: u.promptTokenCount || 0, output: u.candidatesTokenCount || 0, thoughts: u.thoughtsTokenCount || 0 }
    };
  }

  /** Gemini text models this key can call, as [{ id, label }]. */
  async function listModels(opts) {
    var fetchFn = opts.fetchFn || fetch;
    var out = [], token = '';
    for (var page = 0; page < 5; page++) {
      var res = await fetchFn(BASE + '/models?pageSize=100' + (token ? '&pageToken=' + encodeURIComponent(token) : ''), { headers: { 'x-goog-api-key': opts.apiKey } });
      if (!res.ok) throw await errorFrom(res);
      var j = await res.json();
      (j.models || []).forEach(function (m) {
        // Google lists these models as generateContent only; the streaming endpoint comes with it.
        if ((m.supportedGenerationMethods || []).indexOf('generateContent') < 0) return;
        var id = String(m.name || '').replace(/^models\//, '');
        if (/^gemini-/.test(id) && !/(image|tts|embedding|audio|live|robotics|computer-use|vision|transcribe|omni|banana|customtools)/.test(id)) out.push({ id: id, label: m.displayName || id });
      });
      token = j.nextPageToken;
      if (!token) break;
    }
    return out;
  }

  var api = { buildRequest: buildRequest, sseEvents: sseEvents, streamGenerate: streamGenerate, listModels: listModels, GeminiError: GeminiError, BASE: BASE };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.PageBriefGemini = api;
})(typeof self !== 'undefined' ? self : this);
