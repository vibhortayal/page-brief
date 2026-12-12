# Results

Page Brief benchmark, run on 2026-12-12. 16 tasks per model, temperature 0.2, strict JSON schema, one retry with the validation error.

| Model | Tasks | Success | Valid JSON, first try | Valid JSON, after retry | Retries (rescued) | Median first token | Median total | Tokens in / out (avg) | Cost per 100 tasks, paid-tier prices | Cost paid (free tier) |
|---|---|---|---|---|---|---|---|---|---|---|
| `gemini-3.5-flash-lite` | 2 | 100% | 50% | 100% | 1 (1) | 1045 ms | 4136 ms | 525 / 193 | $0.064 | $0 |

- **Success**: the reply is valid JSON in the schema (after at most one retry) and passes the task's automatic content check (`bench/score.js`).
- **Valid JSON, first try / after retry**: the schema check alone, before and after the single retry. "Retries (rescued)": how many replies needed the retry, and how many of those the retry fixed.
- **Latency**: median time to the first streamed token of the first call, and median total time for the task (all calls).
- **Cost**: tokens times the paid-tier list prices in `bench/prices.json`. The runs themselves used the free tier, so the money actually paid was $0. Thinking tokens count as output.
- Calls were paced at one every 4500 ms to stay under the free-tier rate limit; waiting for a rate limit is not counted in latency.

Models: `gemini-3.5-flash-lite`. Raw replies: `bench/results/raw-*.json`.
