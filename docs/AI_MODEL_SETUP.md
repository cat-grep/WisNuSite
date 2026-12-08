# Model evaluation through LiteLLM (OpenAI, Claude, Gemini)

Status: the optional gateway configuration and Node adapter are implemented and
covered by local mock tests. The first [five-case smoke tests](AI_EXPERIMENTS.md#initial-smoke-tests)
verified connectivity: GPT-5.4 mini and Claude Haiku 4.5 each recorded 2/5 automatic
passes, on different cases; model quality is
not release-qualified. Since integration step 5.7 the application's assistant panel uses the
same gateway through the API (`ASSISTANT_GATEWAY_URL`); see [Backend](BACKEND.md#assistant-interpreter).

## 1. Local configuration

Use Node 22+ and Docker Desktop. From the project root in PowerShell:

```powershell
Copy-Item .env.ai.example .env.ai
notepad .env.ai
```

Copy only once; do not overwrite an existing `.env.ai`. This file is ignored by Git.
Leave the existing application `.env` unchanged. To add a provider later, add its
variables to the existing `.env.ai` (`.env.ai.example` lists them all).

Fill in the provider(s) you test; keys are never pasted into chat or committed:

| Provider | Key | Model (exact ID, snapshot when available) | Gateway alias |
| --- | --- | --- | --- |
| OpenAI | `OPENAI_API_KEY` | `OPENAI_EVAL_MODEL=openai/<model-id>` | `wisnusite-eval` |
| Claude | `ANTHROPIC_API_KEY` | `ANTHROPIC_EVAL_MODEL=anthropic/<model-id>` | `wisnusite-eval-claude` |
| Gemini | `GEMINI_API_KEY` (Google AI Studio) | `GEMINI_EVAL_MODEL=gemini/<model-id>` | `wisnusite-eval-gemini` |

- `AI_EVAL_PROVIDER`: `openai` (default), `anthropic` or `gemini`; selects which alias the one
  adapter calls. No model is silently selected.
- For Claude, prefer a dedicated Anthropic Console workspace with a monthly spend limit;
  unlike the request and token ceilings below, that is a hard dollar cap.
- `LITELLM_MASTER_KEY`: a separate random gateway credential. Generate locally with
  `node -e "console.log('sk-'+require('node:crypto').randomBytes(32).toString('hex'))"`.
- `LITELLM_IMAGE`: setup defaults to `ghcr.io/berriai/litellm:main-stable`.
  Before comparing providers, replace this mutable tag with the pulled image digest
  and recreate the gateway. Keep the exact value in `.env.ai` so reports record it.

Recreate the gateway (`up -d --wait --force-recreate`) after changing a model, key or
image; the host adapter and gateway must use the same file.
Each provider has separate account access and billing. This setup does not provision
credits or guarantee that your account can access a particular model.

## 2. Start only the optional gateway

```powershell
docker compose --env-file .env.ai -f compose.ai.yaml -p wisnusite-ai up -d --wait
```

This standalone Compose file does not start or change PostgreSQL or the application.
It binds port 4000 to loopback and uses a file-based model configuration, without an
additional database. The health check tests local process readiness, not paid model
access. No fallback models, automatic retries, or parameter dropping are configured.

Avoid posting expanded `docker compose config`, environment dumps or container
inspection output: these can reveal credentials. Use `config --quiet` for validation.

Provider keys reach the gateway through `env_file: .env.ai`, not `${VAR}` interpolation,
because Compose lets a same-named shell or Windows user variable (for example a personal
`ANTHROPIC_API_KEY`) override `--env-file` values. Model IDs and the master key still
use interpolation; keep those names out of the system environment.

## 3. Validate without paid calls

```powershell
node scripts/check_assistant_evals.cjs
node --test scripts/check_litellm_adapter.cjs scripts/check_assistant_harness.cjs
```

These checks use mock HTTP responses and synthetic fixtures, not a provider or DB.

## 4. Run a five-case development smoke test

The following command makes paid API requests. Check the provider's billing settings
first and select the model intentionally. It calls the provider in `AI_EVAL_PROVIDER`;
to switch for one run without editing `.env.ai`, set it first in the same PowerShell
session (`$env:AI_EVAL_PROVIDER='anthropic'`), which takes precedence over the file.

```powershell
node --env-file=.env.ai scripts/run_assistant_evals.cjs `
  --adapter-module ./evals/assistant/adapters/litellm.cjs `
  --split development --case AI-001,AI-008,AI-017,AI-028,AI-036 `
  --repeats 1 --max-steps 12 --timeout-ms 180000
```

The sample covers catalog, overlay controls, preparation, scope and run execution.
Twelve steps and the shared 30-request default are exploratory limits: exhausting
them is a recorded limit failure, not a completed task. Increase limits deliberately
after inspecting the smoke report; do not use these five results as overall accuracy.

Reports go under `data/processed/assistant-evals/`. Review `adapter_error`, tool
evidence and pending human criteria. A failed authentication/model request is an
integration failure, not evidence of poor reasoning. Automatic passes still require
independent human review. Freeze settings before running the holdout split.

## Limits and reproducibility

- `AI_EVAL_MAX_REQUESTS` caps HTTP attempts across all trials in one Node process.
  Starting another command resets the cap. The proxy should be dedicated to this run.
- `AI_EVAL_MAX_OUTPUT_TOKENS` maps to `max_completion_tokens`; reasoning models may
  consume part of that allowance internally. `AI_EVAL_REASONING_EFFORT` is optional
  and must be supported by the selected model. No temperature is forced.
- `AI_EVAL_REQUEST_TIMEOUT_MS` bounds each request; `--timeout-ms` bounds each trial.
  Cancellation stops follow-up requests but cannot guarantee that upstream inference
  stops or that no cost is incurred after disconnecting.
- These are request/output/time ceilings, **not a hard dollar budget**. Input tokens
  also incur costs. Dollar-cap enforcement and billing reconciliation remain pending.
- Input/output/cache/reasoning token usage is recorded when returned. Cost remains
  unknown rather than being inferred from an unverified price table. Failed network
  requests may still be billed without usage reaching the harness.
- The adapter uses sequential Chat Completions tool calls with non-strict schemas.
  The simulator validates each operation before mutation. Provider errors are reduced
  to status codes to avoid writing echoed secrets into trace files.
- Model name in reports is the configured upstream ID, not proof of the server's
  deployment. Keep the gateway config and environment synchronized and pin its image.
- Fixture answers, expected operations and hidden event scripts are never passed to
  the adapter. The adapter receives observable state, prompts and tool results only.

## 5. Provider differences

Both providers use the same adapter, gateway, transcript, tool schemas, simulator,
scorer and limits; the gateway translates the request format. The description
experiments (`litellm-described.cjs` B, `litellm-typed.cjs` C; see
[description experiment](AI_EXPERIMENTS.md#description-experiments-and-deferred-typed-id-proposal)) follow `AI_EVAL_PROVIDER` too.

- **No Claude extended thinking.** It requires earlier thinking blocks to be sent back on
  tool turns, which this transcript does not keep, so it is never requested. A set
  `AI_EVAL_REASONING_EFFORT` is recorded in reports as "not applied" (no silent
  substitution). Report Claude without thinking against OpenAI's actual setting.
- **Output limit** is sent as `max_tokens` for Claude and `max_completion_tokens` for
  OpenAI, from the same `AI_EVAL_MAX_OUTPUT_TOKENS`.
- **Prompt caching.** OpenAI caches long repeated prefixes automatically. For Claude the
  adapter marks the tool schemas and the first system message as cache breakpoints
  (`cache_control: ephemeral`, about five minutes); the content the model sees is
  unchanged. The changing workspace context is never cached. Reports record the policy
  (`prompt_cache`) and `cached_tokens` / `cache_write_tokens` per request. Runs before
  this change (including the first Claude smoke test) were uncached.
- **Gemini thought signatures** are not replayed either: the transcript is rebuilt from
  harness operations, so for models that require them LiteLLM sends Google's documented
  skip value. Requests succeed, but the model does not see its earlier reasoning, the
  same position as the other providers. `AI_EVAL_REASONING_EFFORT` applies to Gemini.
  Gemini caches repeated prefixes implicitly (`provider-automatic (implicit)`).
- **Free-tier rate limits.** Requests are sequential with no retries, so a per-minute
  limit returns HTTP 429 and fails the trial. Set `AI_EVAL_MIN_REQUEST_INTERVAL_MS` to at
  least 60000 divided by the model's requests-per-minute limit (shown in AI Studio); it
  spaces all requests in one process and is recorded in reports. A daily limit also caps
  how many trials fit in a day (the five-case smoke test needed 17–19 requests).
- Reports record `provider` and adapter name (`litellm-openai`, `litellm-anthropic`,
  `litellm-gemini`).

### Model choice

| Use | Claude | Note |
| --- | --- | --- |
| Development and smoke tests | Claude Haiku 4.5 (`claude-haiku-4-5-20251001`) | Lowest cost current Claude with tool use; comparable role to GPT-5.4 mini |
| Quality comparison, final candidate | Claude Sonnet 5 (`claude-sonnet-5`) | Proposed default for the assistant |

The Anthropic API has no daily free allowance; usage is billed from purchased credits.
Providers with daily complimentary or free usage, at the time of writing (verify the
current terms and limits in each dashboard):

- **OpenAI**: complimentary daily tokens when the project shares inputs and outputs
  with OpenAI (already applied to the first baseline). Fixtures here are synthetic, but
  read the data-sharing terms before enabling it.
- **Google Gemini API**: a free tier with per-minute and per-day request limits for
  some models (typically the Flash and Flash-Lite families). Free-tier prompts may be used
  to improve Google products; the fixtures here are synthetic. Configured as above.

| Use | Gemini | Note |
| --- | --- | --- |
| Free-tier development and smoke tests | A current Flash-Lite or Flash model with a free tier in AI Studio | Pick the exact ID from AI Studio's model list and rate-limit page; prefer a stable (non-preview) ID for comparisons |

## Use the gateway from the application

The app's assistant uses the same gateway. Start the gateway (section 2), then start the
API with both env files and the gateway address as seen from inside Docker:

```powershell
$env:ASSISTANT_GATEWAY_URL="http://host.docker.internal:4000"
docker compose --env-file .env --env-file .env.ai up -d api
Remove-Item Env:ASSISTANT_GATEWAY_URL
```

The API container receives only `LITELLM_MASTER_KEY`, the model name and the reasoning
effort; provider keys stay in the gateway container. `GET /api/assistant/status` then reports
`enabled: true` with the model and today's token use. The server keeps its own daily cap
(`ASSISTANT_DAILY_TOKEN_LIMIT`, default 200,000, in `app.assistant_usage`), separate from
the evaluation ledger below. A plain `docker compose up -d api` turns the assistant off again.

`node scripts/run_assistant_live_api.cjs` (`npm run eval:assistant-live-api`) is a five-request
smoke test through the real endpoint, with plans approved by the script. It uses about 5,400
tokens.

## Stop the gateway

```powershell
docker compose --env-file .env.ai -f compose.ai.yaml -p wisnusite-ai down
```

References: [OpenAI function calling](https://developers.openai.com/api/docs/guides/function-calling),
[LiteLLM file-based Docker setup](https://docs.litellm.ai/docs/proxy/docker_quick_start),
[LiteLLM configuration](https://docs.litellm.ai/docs/proxy/configs).

## Token budget guard

B0 adds a shared local ledger at `data/processed/assistant-evals/budget.json` (ignored by Git). All real transports, including described/typed adapters and the intent interpreter, require it. Missing/expired ledgers, unapproved models or batches, insufficient daily/session/batch allowance, locks and unresolved requests block before network access. Pure injected mock transports do not need a ledger; setting AI_EVAL_BUDGET_FILE also enables enforcement for mocks.

Offline commands:

```powershell
npm run check:eval-budget
node scripts/assistant_budget.cjs status
# First initialization only; never overwrite an existing ledger:
node scripts/assistant_budget.cjs init 23093
```

The example baseline is historical: use fresh account usage for a new installation. The current ledger is initialized for 2026-10-05 UTC with only B0: 0 tokens. AI_EVAL_BATCH selects an already-approved ledger batch; setting it alone does not grant allowance. Batch caps must be explicitly added after reviewing results and current account usage. B1 subsequently completed (3/3; 3,712 tokens); its allowance is closed at actual usage. B2 subsequently completed (13/13; 17,398 tokens), with its allowance closed at actual usage. B3 subsequently completed (4/4 automatic staged checks; 5,300 tokens) with simulated plan approval. Its allowance is also closed at actual usage. B4 also completed (8/8 new phrasing/dialogue cases, 10 calls, 13,224 tokens); its allowance is closed. In the 2026-11-03 cycle, V2E (v2 rerun after the explanation rewrite: 27/27, 34,846 tokens) and V2F (v2 rerun through the Python controller bridge: 27/27, 34,697 tokens) are complete. No further batch is enabled.

Reservations use UTF-8 bytes of the final JSON request plus 4,096 framing tokens and maximum output. This deliberately conservative text-request estimate is not an exact tokenizer or billing guarantee and can block a batch even if expected actual consumption is smaller. Do not automatically increase caps to bypass it. Actual input plus output settles the reservation; cache and reasoning breakdowns are not added twice, following the [OpenAI usage schema](https://developers.openai.com/api/reference/resources/chat/subresources/completions/methods/create). An actual input/output bound violation records usage and blocks further calls.

Only one request may be unresolved at a time, including across processes sharing this file. Exclusive file creation protects ledger updates; concurrent attempts fail rather than wait or retry. Transport/HTTP/JSON failures and missing usage retain reservations and block subsequent calls. Crashes leave a pending reservation or lock; there is no automatic lock expiry, refund, retry or daily reset. Ledger data stores no prompts or credentials.

Recovery is deliberately manual in B0: stop runners, reconcile the account dashboard and saved evidence, preserve the old ledger, and review unresolved charges before changing it or starting a new UTC cycle. Never delete a live lock or reset usage to regain allowance. Cross-device or other-project requests are not coordinated by this local lock; do not run this ledger concurrently via OneDrive on multiple machines. All local runners must use the same ledger path.
