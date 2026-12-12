# Results

Page Brief benchmark, run on 2026-12-12. 16 tasks per row, temperature 0.2. Every reply is validated against the schema; a failed reply gets one retry with the validation error.

## The main comparison

| Model | Tasks | Success | Valid JSON, first try | Valid JSON, after retry | Retries (rescued) | Median first token | Median total | Tokens in / out (avg) | Cost per 100 tasks, at list prices | Really paid for this row |
|---|---|---|---|---|---|---|---|---|---|---|
| `gemini-3.1-flash-lite` · schema-enforced | 16 | 100% | 100% | 100% | 0 (0) | 646 ms | 1322 ms | 282 / 139 | $0.028 | $0 (free tier) |
| `gemini-3.1-flash-lite` · prompt only | 16 | 100% | 93.8% | 100% | 1 (1) | 578 ms | 1601 ms | 299 / 167 | $0.033 | $0 (free tier) |
| `muse:muse-spark-1.3` · schema-enforced | 16 | 100% | 100% | 100% | 0 (0) | 8180 ms | 8847 ms | 483 / 981 | $0.477 | $0.076 |
| `muse:muse-spark-1.3` · prompt only | 16 | 100% | 100% | 100% | 0 (0) | 8529 ms | 9135 ms | 283 / 1029 | $0.473 | $0.076 |

## More models tried

| Model | Tasks | Success | Valid JSON, first try | Valid JSON, after retry | Retries (rescued) | Median first token | Median total | Tokens in / out (avg) | Cost per 100 tasks, at list prices | Really paid for this row |
|---|---|---|---|---|---|---|---|---|---|---|
| `muse:muse-ember-1.0` · schema-enforced | 16 | 100% | 100% | 100% | 0 (0) | 1663 ms | 1892 ms | 483 / 1016 | $0.056 | $0.0089 |
| `muse:muse-ember-1.0` · prompt only | 16 | 100% | 100% | 100% | 0 (0) | 1154 ms | 1246 ms | 283 / 961 | $0.051 | $0.0081 |
| `muse:muse-ember-1.1` · schema-enforced | 16 | 100% | 100% | 100% | 0 (0) | 5276 ms | 5846 ms | 488 / 1104 | n/a | n/a |
| `muse:muse-ember-1.1` · prompt only | 16 | 100% | 100% | 100% | 0 (0) | 3745 ms | 4304 ms | 283 / 1057 | n/a | n/a |

- **Schema-enforced**: the schema is sent to the API (`responseSchema`) and also described in the prompt. **Prompt only**: the schema is only described in the prompt, so the model can break it; this row shows what validating and retrying are worth.
- **Success**: the reply is valid JSON in the schema (after at most one retry) and passes the task's automatic content check (`bench/score.js`).
- **Valid JSON, first try / after retry**: the schema check alone, before and after the single retry. "Retries (rescued)": how many replies needed the retry, and how many of those the retry fixed.
- **Latency**: median time to the first streamed token of the first call, and median total time for the task (all calls).
- **Cost**: tokens times the list prices in `bench/prices.json` (thinking tokens count as output); a model with no price shows n/a. The Gemini runs used the free tier, so nothing was paid for them; the last column shows what was really paid, for the paid models.
- Calls were paced at one every 4500 ms to stay under the free-tier rate limit; waiting for a rate limit is not counted in latency.

Models: `gemini-3.1-flash-lite`, `muse:muse-ember-1.0`, `muse:muse-ember-1.1`, `muse:muse-spark-1.3`. Raw replies: `bench/results/raw-*.json`.
