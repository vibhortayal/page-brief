# Results

Page Brief benchmark, run on 2026-12-12. 16 tasks per row, temperature 0.2. Every reply is validated against the schema; a failed reply gets one retry with the validation error.

| Model | Tasks | Success | Valid JSON, first try | Valid JSON, after retry | Retries (rescued) | Median first token | Median total | Tokens in / out (avg) | Cost per 100 tasks, paid-tier prices | Cost paid (free tier) |
|---|---|---|---|---|---|---|---|---|---|---|
| `muse:muse-ember-1.0` · schema-enforced | 2 | 100% | 100% | 100% | 0 (0) | 1784 ms | 2002 ms | 466 / 921 | $0.051 | $0 |
| `muse:muse-ember-1.0` · prompt only | 2 | 100% | 100% | 100% | 0 (0) | 1332 ms | 1465 ms | 266 / 842 | $0.045 | $0 |

- **Schema-enforced**: the schema is sent to the API (`responseSchema`) and also described in the prompt. **Prompt only**: the schema is only described in the prompt, so the model can break it; this row shows what validating and retrying are worth.
- **Success**: the reply is valid JSON in the schema (after at most one retry) and passes the task's automatic content check (`bench/score.js`).
- **Valid JSON, first try / after retry**: the schema check alone, before and after the single retry. "Retries (rescued)": how many replies needed the retry, and how many of those the retry fixed.
- **Latency**: median time to the first streamed token of the first call, and median total time for the task (all calls).
- **Cost**: tokens times the paid-tier list prices in `bench/prices.json`. The Gemini runs used the free tier, so the money actually paid was $0. Thinking tokens count as output. A model with no price in `bench/prices.json` shows n/a.
- Calls were paced at one every 4500 ms to stay under the free-tier rate limit; waiting for a rate limit is not counted in latency.

Models: `muse:muse-ember-1.0`. Raw replies: `bench/results/raw-*.json`.
