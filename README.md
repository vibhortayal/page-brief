# Page Brief

A Chrome extension that gives you a short, structured brief of the page you are reading. The reply **streams in** as Gemini writes it, must **match a JSON schema**, and is **checked every time**: if it does not match, the extension asks once more, showing the model its own validation errors.

```json
{ "summary": "...", "key_points": ["3 to 5 items"], "tags": ["1 to 5 lowercase tags"], "tone": "neutral | positive | negative | mixed", "reading_minutes": 4 }
```

Built for Assignment 2 (LLM calls from a Chrome extension: streaming, structured output, validation and retry, and a baseline comparison of two models). The extension itself uses only the Gemini **free tier**; the benchmark compares one Gemini model with one Muse model.

## Use it

1. Get a free key at [Google AI Studio](https://aistudio.google.com/apikey).
2. `chrome://extensions` → **Developer mode** → **Load unpacked** → pick this folder.
3. Click the Page Brief button. Paste the key in the side panel, press **Refresh** to load the models your key can call, pick one, and press **Brief this page**. Select some text first to brief only that.

The **Demo** tick box makes the first reply invalid on purpose so you can watch the retry happen.

## How it works

| Step | Where |
|---|---|
| Ask for JSON in the schema: `responseMimeType` and `responseSchema`, plus the same rules in the prompt | `lib/gemini.js`, `lib/brief.js` |
| Stream: server-sent events from `streamGenerateContent?alt=sse`, shown as they arrive; first-token time is measured | `lib/gemini.js` (`sseEvents`, `streamGenerate`) |
| Validate every reply against the schema (strict JSON, no code fences, no extra properties) | `lib/schema.js` |
| On failure, retry **once**: the model sees its bad reply and the list of errors | `lib/brief.js` (`runBrief`) |
| Show the brief, how many calls it took, tokens and time | `sidepanel.js` |

The validator is written by hand on purpose: the usual one (Ajv) builds code with `new Function`, which Chrome's Manifest V3 extension pages do not allow.

## Results

Two models, 16 tasks each, run on 2026-12-12 (`bench/results/RESULTS.md` and the raw replies are in `bench/results/`):

- `gemini-3.1-flash-lite`: Google's free tier.
- `muse-ember-1.0`: Meta's cheapest Muse model, paid per token.

| Model | Tasks | Success | Valid JSON, first try | Valid JSON, after retry | Retries (rescued) | Median first token | Median total | Tokens in / out (avg) | Cost per 100 tasks, at list prices | Really paid for this row |
|---|---|---|---|---|---|---|---|---|---|---|
| `gemini-3.1-flash-lite` · schema-enforced | 16 | 100% | 100% | 100% | 0 (0) | 646 ms | 1322 ms | 282 / 139 | $0.028 | $0 (free tier) |
| `gemini-3.1-flash-lite` · prompt only | 16 | 100% | 93.8% | 100% | 1 (1) | 578 ms | 1601 ms | 299 / 167 | $0.033 | $0 (free tier) |
| `muse:muse-ember-1.0` · schema-enforced | 16 | 100% | 100% | 100% | 0 (0) | 1663 ms | 1892 ms | 483 / 1016 | $0.056 | $0.0089 |
| `muse:muse-ember-1.0` · prompt only | 16 | 100% | 100% | 100% | 0 (0) | 1154 ms | 1246 ms | 283 / 961 | $0.051 | $0.0081 |

**Schema-enforced**: the schema is sent to the API and described in the prompt. **Prompt only**: described in the prompt, not enforced, so the model can break it. **Success** = a valid reply that also passes the task's own content check. Latency is the median time to the first streamed token and to the end. "Cost at list prices" is tokens times the price in `bench/prices.json` (the Muse prices come from third-party price sites, not Meta's own rate card); the last column is what was really paid.

What the numbers say:

- **Both models did every task** (100% success), so with 16 tasks this baseline does not separate them on quality.
- **The API-side schema works, but validation still earns its place.** With the schema enforced, neither model ever broke it. Without it, Gemini broke the schema once in 16 tasks (93.8% valid on the first try), and the single retry with the error message fixed it (100% after the retry).
- **Gemini 3.1 Flash-Lite is faster**: about 0.6 s to the first token against 1.2 to 1.7 s for Muse Ember.
- **Muse Ember thinks a lot**: about 1,000 output tokens per task, of which roughly 860 are thinking tokens and only about 150 are the reply (Gemini 3.1 Flash-Lite sends no thinking tokens here). That is why Muse costs about twice as much per 100 tasks at list prices even though its per-token price is lower. The whole Muse benchmark (32 task runs) cost about 1.7 cents.
- Caveats: one run, 16 short texts, temperature 0.2. Rankings could change on longer or messier pages, and models change over time.

### Run the benchmark yourself

```
npm install
npm run models                      # the models your keys can call
npm run bench                       # 16 tasks x 2 models x 2 modes, paced under the free-tier limit
npm run report                      # rebuild bench/results/RESULTS.md from every raw run
```

Put `GEMINI_API_KEY=your-key` (and, for the Muse model, `MUSE_API_KEY=your-key`) in a file named `.env` in this folder (it is in `.gitignore`), or export them in your shell. Pick the models in `bench/models.json` or with `--models a,b`: a plain name is a Gemini model, `muse:NAME` runs on Meta's Muse API. Each run writes its own `bench/results/raw-*.json`; the report merges them, newest result winning. The task set is `bench/tasks.js`: 16 short texts written for this, each with an automatic check (`bench/score.js`) on top of the schema check, including a non-English text, a one-sentence text, a long text and a prompt-injection attempt.

What the columns mean: **Success**: valid reply that also passes the content check. **Valid JSON**: the schema check alone, before and after the one retry. **Latency**: median time to the first streamed token and to the end. **Cost**: tokens times paid-tier list prices (`bench/prices.json`); the free tier itself costs $0.

## Privacy

- The API key stays in `chrome.storage.local` on your computer and goes only in the `x-goog-api-key` header to `generativelanguage.googleapis.com`.
- When you press **Brief**, the page text (or your selection, cut to 12,000 characters) and the page address **without** its query and hash are sent to Google. On the free tier, Google may use what you send to improve its products. Do not brief pages with private content.
- Nothing is stored except the key, the model name and the demo switch.
- The benchmark sends only the 16 sample texts in `bench/tasks.js` (written for this project, no personal data) to Google and to Meta.

## Develop

```
npm run check     # lint, 33 unit tests, 9 end-to-end tests in real Chromium (the Gemini API is faked)
```

Plain JavaScript, no build step. MIT licensed.
