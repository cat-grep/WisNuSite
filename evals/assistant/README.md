# Assistant evaluation assets

See [evaluation plan](../../docs/AI_EVALUATION_PLAN.md) and
[50-case review copy](../../docs/AI_EVALUATION_CASES.md).

`v1/fixtures.json` and `v1/cases.json` remain the source of truth for the original manual-feature/tool-loop suite. The redesigned six-stage suite is `v2/cases.json`; see below. Both are versioned separately. The v1 assets are synthetic,
English, model-independent assets based on the current manual UI. They neither
connect a model nor execute application operations. Expected operation names are
evaluation aliases with implementation references in the fixture capability map.

```sh
node scripts/check_assistant_evals.cjs
node scripts/check_assistant_evals.cjs --write
```

`npm run check:evals` is an alias for the read-only validation command.

The first command validates assets and checks that the Markdown review copy is up
to date. `--write` regenerates that copy after successful structural validation.
It requires Node only; no Docker, provider key, browser or paid call is needed.

The [offline harness](harness/README.md) now executes the 50 cases with simulated
tools, positive/negative controls, contract scoring, traces and independent review
packets. Run `npm run check:eval-harness` then `npm run eval:controls`. It includes
an optional [LiteLLM/OpenAI adapter](../../docs/AI_MODEL_SETUP.md), tested with mock
HTTP responses. A first [OpenAI smoke test](../../docs/AI_EXPERIMENTS.md#initial-smoke-tests) is complete;
broader comparison and independent human review remain pending.

For provider adapters, read setup/observable tool fixtures separately from `expected`.
Never include gold operations, criteria or future event payloads in model context.
Do not execute against a production database. See the plan for splits, scoring,
provider fairness and the distinction between asset validation and model evaluation.

## Six-stage suite v2

[v2/cases.json](v2/cases.json) defines 55 English stage-oriented cases (44 development, 11 reserved; SA-051 to SA-055 added with intent contract version 2). The actions of contract versions 3 (layer finding) and 4 (comparing runs) have no cases yet. The [generated case matrix](../../docs/AI_EVALUATION_PLAN.md#six-stage-evaluation-suite-v2) lives in the existing evaluation plan, avoiding another document.

```sh
node scripts/check_staged_suite.cjs
node scripts/check_staged_suite.cjs --write
```

These commands validate design and render documentation offline; they do not execute evaluations. Readiness distinguishes 41 controller cases, 5 conversation/browser adapters and 9 planned capabilities. Development has 32 controller cases, 5 adapters and 7 planned cases; the 11 holdout assignments have 9 controller and 2 planned cases. Historical live holdout results are in the experiment log; a holdout assignment does not mean a case has never run. The older staged runner accepts AI-xxx development cases, not SA-xxx. Never relabel B1-B4 results as v2 scores.

### Offline v2 execution

`npm run eval:staged-offline` selects 32 controller-ready development cases plus five conversation/browser cases using fixed intent, simulated host decisions and injected faults. It writes manifests, per-case traces and a coverage summary to ignored data/processed/assistant-evals/v2-offline-* directories. Eleven holdouts are excluded and seven development cases are blocked on capabilities. Four browser cases also require the local API in fixture mode; unavailable prerequisites are reported as blocked_harness, not passes.

`npm run check:staged-runner` tests independent state/approval/job assertions and negative controls (no-op, unauthorized writes, wrong counts and duplicate jobs). The runner has no provider or holdout option. Understand is explicitly marked supplied_not_model_assessed; human explanation review and strict success stay pending. No provider key or paid model call is used. Controller/conversation cases use synthetic fixtures. The four UI cases require Playwright, an installed browser and the local stack in fixture mode; use a development database.

`npm run check:staged-extensions` independently verifies the five extension adapters and negative scoring controls. Browser cases use an injected deterministic intent at the parser seam; actual confirmation, stale-state checks, local mutations and Undo execute in the full frontend. No live language accuracy is inferred.

### Live v2 controller development batches

`node scripts/aggregate_staged_live.cjs <name> <evidence-dir>...` computes the M4 metrics from live evidence. After a commit that freezes the implementation, `node --env-file=.env.ai scripts/run_staged_live.cjs <holdout ids> --holdout` runs reserved holdouts once (it refuses uncommitted assistant, evaluation or runner files and any case already run). `node --env-file=.env.ai scripts/run_staged_live.cjs SA-001,SA-002` calls the configured provider and requires an approved ledger batch via AI_EVAL_BATCH. It accepts up to five unique controller-ready development IDs, rejects holdouts/planned/extension IDs, and stops on the first failed automatic check. The host supplies scripted approval/fault events; only user text and observable context reach the interpreter. It writes manifests, hashes, usage and raw results. Strict success remains pending human review. The first 27-case live pass and disclosed rescoring are recorded in AI_EXPERIMENTS.md; historical reports are never overwritten.

### Human review export

`node scripts/export_staged_reviews.cjs` exports the October 6 live v2 aggregate into a local REVIEW.md and two independent reviewer CSV templates. Existing filled CSV files are preserved. See the human-review section of AI_EVALUATION_PLAN.md; do not use the v1 review merger for these six-stage CSVs.
