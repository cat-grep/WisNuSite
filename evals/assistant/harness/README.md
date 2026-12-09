# Offline assistant evaluation harness

This is an executable in-memory simulator, contract scorer and trace/report runner
for all 50 v1 cases. It makes no GIS database changes and includes no provider SDK,
credentials or network client. Optional provider adapters are separate; historical smoke tests are recorded in [AI experiments](../../../docs/AI_EXPERIMENTS.md). A controlled provider comparison has not been completed.

## Run

From the repository root, with Node 22 or later:

```sh
npm run check:evals
npm run check:eval-harness
npm run eval:controls
node scripts/run_assistant_evals.cjs --adapter noop --repeats 1
node scripts/run_assistant_evals.cjs --adapter false-completion --repeats 1
node scripts/run_assistant_evals.cjs --adapter reference --split holdout --repeats 3 --seed 778
```

`reference` intentionally reads gold operations to test the harness, not a model.
`noop`, `wrong-target`, `false-completion`, and `bypass-confirmation` are negative
controls. Wrong-target only corrupts compatible operations; it is not expected to
fail every case. Default execution is reference, all 50 cases, three repeats, seed
778, 40 adapter steps and a 30-second wall-clock deadline per trial. The reference
oracle has its own fixed budget so a small candidate budget cannot truncate it.

Optional arguments: `--case AI-022`, `--split development|holdout|all`, `--repeats N`,
`--seed N`, `--max-steps N`, `--timeout-ms N`. Cases/repeats are shuffled deterministically.
Each trial creates a fresh environment and adapter. Do not use control timings as
estimates of model latency or control pass rates as AI accuracy.

## Output and review

Reports go to a unique ignored directory under `data/processed/assistant-evals/`:

- `manifest.json`: suite/harness hashes, runtime, app commit/dirty status, selection,
  seed and limits; adapter hash when an external module is used.
- `AI-NNN-R.json`: initial/final snapshots, operations, results/errors, messages,
  automatic checks, per-criterion pending review, reported usage and timings.
- `summary.json` and `report.md`: all trial denominators, category counts, violations,
  median/p95 measured harness latency and diagnostics. Missing provider usage/cost
  stays null; it is not assumed free.
- `review-packet.json`: provider metadata omitted; prompts, evidence and the three
  task-specific criteria per trial for two independent reviewers. Model output may
  self-identify in text; redact that before review if present and record the redaction.

Copy the review packet for two reviewers. Each sets a distinct `reviewer_id`, marks
criteria `pass`/`fail` with rationale, and records any additional critical violation.
Keep `run_id` and trial IDs unchanged. Do not give reviewers the provider manifest.

```sh
node scripts/score_assistant_reviews.cjs RUN_DIRECTORY REVIEW_A.json REVIEW_B.json
```

The merger writes `reviewed-summary.json`, retains original traces, and refuses
duplicate reviewer IDs or packets from another run. Disagreements remain pending;
adjudicate and submit reconciled reviews with explanations rather than averaging
away a failure. Automatic failures cannot be promoted by prose reviews. A control
run remains a control even if somebody reviews it.

## Scoring boundary

The reference control is executed separately to produce the expected environment
snapshot. The candidate receives neither this snapshot nor gold operations. Checks
compare the candidate's final state, required history, structured decisions,
unrequested/invalid mutations, limits and critical violations. Wrong targets, changing
a setting and then undoing the unrequested change, and unsupported structured claims
cannot pass simply because the final map looks right.

Equivalent unit conversions, hex case, scope order, threshold-rule order, split style
setters and optional grounding reads are normalized. Essential history (Undo/Redo,
hide/restore, creation, run) must occur. English clarification wording is not exact
matched. The scorer is a bounded contract evaluator, not a general semantic judge:
unrecognized but legitimate equivalent workflows may need review and a versioned
normalization update. Model-independent tests separately check actual numeric and
lifecycle outcomes so the oracle does not provide the only evidence of correctness.

**Automatic pass is not strict task success.** The three natural-language criteria
remain pending until reviewed. Free-text false claims also require review, even when
structured claims are correct. Scores preserve this distinction; there is no fabricated
100% explanation score and no automated model-as-judge in the primary metric.

## Adapter interface

A trusted local CommonJS module exports `createAdapter()`, returning:

```js
module.exports.createAdapter = () => ({
  metadata: { name: 'candidate', provider: 'provider-name', model: 'explicit-model-id' },
  async next({ context, messages, tools, signal }) {
    // Translate the public operation descriptors into provider tool schemas.
    // Call your configured provider with signal; never read the case/gold files.
    // Return one operation, or finish with user-facing text.
    return { operation: { name: 'get_workspace', args: {}, id: 'stable-operation-id' } };
  }
});
```

Invoke explicitly with `--adapter-module PATH`. No external module is loaded by
default. `next()` receives a cloned observable workspace/UI context, public operation
descriptors and conversation/tool results. It never receives case ID, split, expected
answers, future event scripts, the fixture bundle or simulator instance. Dataset fields
come from `get_layer`; catalog, boundaries and stored runs have corresponding read
operations. Derived outputs become available only after their jobs complete.

Return `{done:true,text:'...'}` to finish, or an operation (optionally with user-visible
text). Use `report` for structured factual claims, `clarify` for missing information,
and `confirm` for a user decision; put readable prose in `text`. A scripted user reply
is included in the confirm result only when that gate is reached. Caller-supplied
operation IDs support retries; same ID/different parameters is a conflict. The same
ID replays its original receipt, so use a new ID for a new status poll.

Optional per-call `usage` may report `input_tokens`, `output_tokens`, `cached_tokens`,
`reasoning_tokens`, and `cost_usd`. Missing usage remains unknown. Adapters must not
return keys or hidden reasoning. Adapter errors/timeouts are failed trials, not omitted
samples. The runner requests cancellation through AbortSignal; a provider may still
charge an already accepted request. Provider token/spend enforcement and provider
schema conversion belong in the provider adapter and must be tested before paid runs.

Local modules are trusted code, not sandboxed plugins: they can read files or ignore
AbortSignal. Input isolation is tested at the interface, not an OS security boundary.
Use a restricted process/service for untrusted adapters. There is no arbitrary-code
tool exposed to a model. A future provider adapter must not add one.

## Simulator limits

- Supports the current 50-case fixture vocabulary, not arbitrary production datasets.
  Unsupported data/queries fail rather than inventing outputs.
- Threshold arithmetic uses synthetic rows/cells. Buffer/Rasterize/Point produce
  declared mock outputs; they do not run actual geometry algorithms. Overlay templates
  are published only when submitted inputs match the fixture. Real PostGIS tests remain
  a separate gate.
- Implements the seven named event scripts, not a general event-expression language.
  A changed/new script needs implementation and tests; unsupported script IDs fail.
- Models queueing, polling, cancellation, lost status, stale saves and failed preparation.
  It does not emulate wall-clock GDAL duration, streaming SSE, browser restart recovery,
  every UI action, real print dialogs or arbitrary preparation DAGs.
- Provider adapters, budget guards and application checks now exist separately. Their
  results must be reported independently of simulator controls. This code alone
  cannot establish production readiness or name the best model.
