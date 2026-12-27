# TWIGGY AI — Automated Evaluation Suite

Runs live end-to-end evaluations against:
- Real **Gemini** (`GEMINI_MODEL` from `.env`)
- Real **Fastify `/mcp`** server (exact 8 tools)
- Isolated **`TEST_DATABASE_URL`** (`twiggy-ai-test` — hard-blocked from targeting `DATABASE_URL` or `DIRECT_URL`)

## Commands

```bash
# Run the mandatory 25 official intents + adversarial prompt-injection probes
npm run evals

# Run all 40 official intents
npm run evals -- --all

# Run specific intent IDs
npm run evals -- --ids=1,4,5,6,12

# Resume an interrupted run
npm run evals -- --resume

# Configure concurrency (1..3; default 1 to stay gentle on Gemini rate limits)
npm run evals -- --concurrency=2 --limit=25
```

Results (including per-intent tool sequences, latency, token usage, estimated cost, and failure analysis) are checkpointed to `scripts/evals/results.json`.
