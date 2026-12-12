# Page Brief

A Chrome extension that gives you a short, structured brief of the page you are reading. The reply **streams in** as Gemini writes it, must **match a JSON schema**, and is **checked every time**: if it does not match, the extension asks once more, showing the model its own validation errors.

```json
{ "summary": "...", "key_points": ["3 to 5 items"], "tags": ["1 to 5 lowercase tags"], "tone": "neutral | positive | negative | mixed", "reading_minutes": 4 }
```

Built for Assignment 2 (LLM calls from a Chrome extension: streaming, structured output, validation and retry, and a baseline comparison of two models). It uses only the Gemini **free tier**.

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

See [`bench/results/RESULTS.md`](bench/results/RESULTS.md) (written by the benchmark; the table is copied below once it has run).

> Not run yet.

### Run the benchmark yourself

```
npm install
npm run models                      # the models your key can call
npm run bench                       # 16 tasks x 2 models, paced under the free-tier limit
```

Put `GEMINI_API_KEY=your-key` in a file named `.env` in this folder (it is in `.gitignore`), or export it in your shell, or save it in `~/.config/page-brief/key`. Pick the two models in `bench/models.json` (or `--models a,b`). The task set is `bench/tasks.js`: 16 short texts written for this, each with an automatic check (`bench/score.js`) on top of the schema check, including a non-English text, a one-sentence text, a long text and a prompt-injection attempt.

What the columns mean: **Success**: valid reply that also passes the content check. **Valid JSON**: the schema check alone, before and after the one retry. **Latency**: median time to the first streamed token and to the end. **Cost**: tokens times paid-tier list prices (`bench/prices.json`); the free tier itself costs $0.

## Privacy

- The API key stays in `chrome.storage.local` on your computer and goes only in the `x-goog-api-key` header to `generativelanguage.googleapis.com`.
- When you press **Brief**, the page text (or your selection, cut to 12,000 characters) and the page address **without** its query and hash are sent to Google. On the free tier, Google may use what you send to improve its products. Do not brief pages with private content.
- Nothing is stored except the key, the model name and the demo switch.

## Develop

```
npm run check     # lint, 33 unit tests, 9 end-to-end tests in real Chromium (the Gemini API is faked)
```

Plain JavaScript, no build step. MIT licensed.
