# Page Brief

**Demo video:** [https://youtu.be/W5kU9zcLPzc](https://youtu.be/W5kU9zcLPzc)

Built for Assignment 2: LLM calls from a Chrome extension with streaming, structured output, validation and retry, and a baseline comparison of two models. The extension itself uses only the Gemini **free tier**; the benchmark compares one Gemini model with one Muse model.

A Chrome extension that gives you a short, structured brief of the page you are reading. The reply **streams in** as Gemini writes it, must **match a JSON schema**, and is **checked every time**: if it does not match, the extension asks once more, showing the model its own validation errors.

```json
{ "summary": "...", "key_points": ["3 to 5 items"], "tags": ["1 to 5 lowercase tags"], "tone": "neutral | positive | negative | mixed", "reading_minutes": 4 }
```

## The schema

Every reply is one JSON object with exactly these five fields (no others). The schema is in `lib/schema.js`.

| Field | Rule |
|---|---|
| `summary` | string, 20 to 400 characters |
| `key_points` | array of 3 to 5 strings, each 5 to 200 characters |
| `tags` | array of 1 to 5 strings, each matching `^[a-z0-9-]{2,24}$` (lowercase letters, digits, hyphens) |
| `tone` | one of `neutral`, `positive`, `negative`, `mixed` |
| `reading_minutes` | whole number, 1 to 60 |

Gemini accepts only a simplified schema, so the copy sent to the API leaves out the tag pattern, the string lengths and the no-extra-fields rule. The extension's own validator checks all of them on every reply.

## The loop

The side panel shows each step as it happens, with the real data:

1. **Send the prompt and the schema.**
2. **Parse the reply as JSON.**
3. **Validate each field against the schema** (a pass or fail per field, with the exact error).
4. **If it fails, send the error message back and ask again.** One retry, so two attempts in all.
5. **If it still fails, hand the case to a person.**

## Use it

1. Get a free key at [Google AI Studio](https://aistudio.google.com/apikey).
2. `chrome://extensions` → **Developer mode** → **Load unpacked** → pick this folder.
3. Click the Page Brief button. Paste the key in the side panel, press **Refresh** to load the models your key can call, pick one, and press **Brief this page**. Select some text first to brief only that.

Two **Demo** tick boxes break replies on purpose: the first makes only the first reply invalid (watch the retry fix it), the second makes every reply invalid (watch the hand-off to a person). A third one, **step through**, makes the run wait for a **Next** button at each step, so you can read the trace as it builds. A fourth, **Prompt only**, stops the schema being sent to the API, so real failures happen more often.

## How it works

| Step | Where |
|---|---|
| Ask for JSON in the schema: `responseMimeType` and `responseSchema`, plus the same rules in the prompt | `lib/gemini.js`, `lib/brief.js` |
| Stream: server-sent events from `streamGenerateContent?alt=sse`, shown as they arrive; first-token time is measured | `lib/gemini.js` (`sseEvents`, `streamGenerate`) |
| Validate every reply against the schema (strict JSON, no code fences, no extra properties) | `lib/schema.js` |
| On failure, retry **once**: the model sees its bad reply and the list of errors | `lib/brief.js` (`runBrief`) |
| If the retry fails too, **hand the case to a person**: the last reply opens in an editable box with the same checks running as they type, plus a "Copy report" button (replies and errors, not the page text) | `sidepanel.js` (`showHandoff`), `lib/brief.js` (`report`) |
| Show each step of the loop as a trace in the panel, then the brief, how many calls it took, tokens and time | `sidepanel.js` (`showStep`) |

The validator is written by hand on purpose: the usual one (Ajv) builds code with `new Function`, which Chrome's Manifest V3 extension pages do not allow.

## Results

16 short texts, each run in two modes, on 2026-12-12 (`bench/results/RESULTS.md` has the same tables; the raw replies are in `bench/results/`). **The main comparison is Gemini against Spark:**

- `gemini-3.1-flash-lite`: Google's free tier.
- `muse:muse-spark-1.3`: Meta's Muse Spark, paid per token.

<!-- results:start -->
| Model | Tasks | Success | Valid JSON, first try | Valid JSON, after retry | Retries (rescued) | Median first token | Median total | Tokens in / out (avg) | Cost per 100 tasks, at list prices | Really paid for this row |
|---|---|---|---|---|---|---|---|---|---|---|
| `gemini-3.1-flash-lite` · schema-enforced | 16 | 100% | 100% | 100% | 0 (0) | 646 ms | 1322 ms | 282 / 139 | $0.028 | $0 (free tier) |
| `gemini-3.1-flash-lite` · prompt only | 16 | 100% | 93.8% | 100% | 1 (1) | 578 ms | 1601 ms | 299 / 167 | $0.033 | $0 (free tier) |
| `muse:muse-spark-1.3` · schema-enforced | 16 | 100% | 100% | 100% | 0 (0) | 8180 ms | 8847 ms | 483 / 981 | $0.477 | $0.076 |
| `muse:muse-spark-1.3` · prompt only | 16 | 100% | 100% | 100% | 0 (0) | 8529 ms | 9135 ms | 283 / 1029 | $0.473 | $0.076 |

**More models tried** (same tasks, same settings):

| Model | Tasks | Success | Valid JSON, first try | Valid JSON, after retry | Retries (rescued) | Median first token | Median total | Tokens in / out (avg) | Cost per 100 tasks, at list prices | Really paid for this row |
|---|---|---|---|---|---|---|---|---|---|---|
| `muse:muse-ember-1.0` · schema-enforced | 16 | 100% | 100% | 100% | 0 (0) | 1663 ms | 1892 ms | 483 / 1016 | $0.056 | $0.0089 |
| `muse:muse-ember-1.0` · prompt only | 16 | 100% | 100% | 100% | 0 (0) | 1154 ms | 1246 ms | 283 / 961 | $0.051 | $0.0081 |
| `muse:muse-ember-1.1` · schema-enforced | 16 | 100% | 100% | 100% | 0 (0) | 5276 ms | 5846 ms | 488 / 1104 | n/a | n/a |
| `muse:muse-ember-1.1` · prompt only | 16 | 100% | 100% | 100% | 0 (0) | 3745 ms | 4304 ms | 283 / 1057 | n/a | n/a |
<!-- results:end -->

**Schema-enforced**: the schema is sent to the API and described in the prompt. **Prompt only**: described in the prompt, not enforced, so the model can break it. **Success** = a valid reply that also passes the task's own content check. Latency is the median time to the first streamed token and to the end. "Cost at list prices" is tokens times the price in `bench/prices.json` (the Muse prices come from third-party price sites, not from Meta's own rate card; `muse-ember-1.1` has no price, so it shows n/a); the last column is what was really paid.

What the numbers say:

- **Every model did every task** (100% success, all four model and mode combinations), so with 16 tasks this baseline does not separate them on quality.
- **The API-side schema works, but validation still earns its place.** With the schema enforced, no model ever broke it. Without it, Gemini broke the schema once in 16 tasks (93.8% valid on the first try), and the single retry with the error message fixed it (100% after the retry). The Muse models did not break it in either mode.
- **Gemini is much faster**: about 0.6 s to the first token and 1.3 to 1.6 s in total, against about 8 s to the first token and 9 s in total for Spark, roughly 13 to 15 times slower to start.
- **Spark is much more expensive**: about $0.48 per 100 tasks at list prices against $0.03 for Gemini, which is about 17 times more (and Gemini was free here). The 32 Spark task runs cost about 15 cents; all the Muse runs together cost about 19 cents (the Ember 1.1 share is an estimate at Ember 1.0's price, since it has no price).
- **No Muse model was faster than Gemini.** The fastest was `muse-ember-1.0` (1.2 to 1.7 s to the first token); the newer `muse-ember-1.1` was slower than 1.0 (3.7 to 5.3 s).
- **The Muse models think a lot**: about 1,000 output tokens per task, of which 84 to 87% are thinking tokens; the visible reply is only about 140 to 165 tokens. Gemini 3.1 Flash-Lite sends no thinking tokens here. That is where Muse's time and money go.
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
- Nothing is stored except the key, the model name and the four tick-box settings.
- The benchmark sends only the 16 sample texts in `bench/tasks.js` (written for this project, no personal data) to Google and to Meta.

## Develop

```
npm run check     # lint, unit tests, end-to-end tests in real Chromium (the Gemini API is faked)
```

Plain JavaScript, no build step. MIT licensed.
