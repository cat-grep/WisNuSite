# AI development and evaluation plan

Updated 2026-11-26. The six-stage controller is integrated into the application. M4 evaluated intent contract version 2 live: 31 of 32 development cases, holdout 7 of 9 with two critical violations that were fixed afterwards, and a dual model review ([AI experiments](AI_EXPERIMENTS.md)). Contract versions 3 (layer finding) and 4 (comparing runs) have no cases yet; that round is the next evaluation step. The baseline list below is the 2026-10-05 state kept for the record. Current acceptance tests are English-only. This document owns development sequencing, batch budgets, scoring and comparison methodology.

## Development roadmap and batch budgets

Updated 2026-10-05. Product UI, assistant responses, documentation and acceptance tests are English-only. This roadmap owns AI sequencing.

### Baseline on 2026-10-05 (before integration)

- The application chat now has deterministic mock clarification and plan-review cards, including approve/reject and local stale-state blocking. Real model tests still use an isolated synthetic simulator, not production PostGIS.
- Code enforces Understand, Ground, Plan, Execute, Validate and Explain. One interpretation request can serve all six stages; six models or calls are unnecessary.
- Supported intent: add a new layer, modify an existing layer, select scope and run/show a prepared overlay. Preparation and remaining UI operations need additional contracts.
- The prototype requires matching plan approval, exposes before/after changes, and checks stale state. Mock browser review exists; real-controller integration, atomic production revision checks and durable recovery remain pending.
- I09-I11 were replaced with English prompts and passed B1 on 2026-10-05 (3/3; 3,712 tokens). Historical mixed-language 12/13 is not the current suite's score. I13 previously confused add with modify; after a generic instruction revision, B2 passed all 13 English intent cases once (17,398 tokens). B4 subsequently passed eight new phrasing/dialogue probes once; repeated stability and independent holdout testing remain pending.
- B0 now implements a persistent shared ledger, per-request reservations and daily/session/batch limits. Unknown usage or a concurrent pending request blocks further calls. Account usage outside these runners remains outside local enforcement.

### Development phases and gates

| Phase | Work | Exit evidence |
| --- | --- | --- |
| 1. Offline baseline and budget control | Validate fixtures, scoring, adapter and controller contracts. Add persistent budget reservations before unattended batches. | Offline checks pass. Exhausted or unknown budget stops new calls; concurrent runners cannot double-spend reservations. |
| 2. English intent reliability | Test I09-I11, diagnose I13, add balanced English paraphrases for new/existing instances, ambiguity, units and compound requests. | Correct actions, targets and parameters; clarify genuine ambiguity. Re-run all 13 intent cases after a fix. No mutations during interpretation. |
| 3. Plan review | Exercise missing approval, reject, replay, stale workspace and cancellation. Build clear before/after review cards. | No write without matching approval. Changes to the workspace require a fresh review. Synthetic approval is not evidence of user acceptance. |
| 4. Staged execution | Test AI001, AI008, AI028 and AI036 in fresh simulated workspaces; then add threshold, buffer, rasterize and inversion contracts. | Receipts match observed state; unrelated settings and sources survive; failures and cancellation never produce false completion. |
| 5. Application integration | Connect shared manual/AI operations, server validation, atomic revisions, idempotency, plan cards, visible progress, wait/cancel and recovery. Start with a mock interpreter and isolated PostGIS fixtures. | Manual and AI operations yield equivalent state and raster results. No duplicate jobs after retry; cancellation reports actual terminal status. |
| 6. Feature coverage | Add scenarios, history, compare, navigation, explanations and print/export handoffs incrementally. | Each supported operation has a contract, deterministic test and evaluation case. Native dialogs remain user handoffs. |
| 7. Objective comparison | Run 40 development cases in small batches; freeze implementation before the 10 holdout cases. Compare other models on identical supported contracts and context. | Separate per-case success, critical failures, clarification, latency, input/output usage and cost per successful task. Report human review separately. |
| 8. Release | Repeat the frozen supported suite three times when budget permits; complete independent review and deployment tests. | Meet evaluation-plan targets. Zero observed critical failures is required, not proof of zero future risk. Manual functionality works without an AI key. |

Use milestone gates rather than a fixed deadline. MCP and multiple agents are not prerequisites. Defer additional providers until the OpenAI intent/controller baseline is stable. Unsupported controller capabilities must be reported separately from model failures.

### Current quota and today's plan

The plan below starts from the tokens already used in the provider's daily quota cycle on 2026-10-05.

| Item | Tokens |
| --- | ---: |
| Daily eligible-model group quota | 2,500,000 |
| Reported baseline | 23,093 |
| Remaining before reserve | 2,476,907 |
| Proposed safety reserve | 250,000 |
| Planning allowance after reserve | 2,226,907 |
| Proposed additional testing ceiling today | 100,000 |

The allowance is not a spending target. B0-B4 have now completed; the reported baseline does not include later tracked requests. B1-B4 used 39,634 tokens, bringing locally accounted usage to 62,727. Other account activity is not included.

The incentive resets at 00:00 UTC (19:00 Chicago during daylight saving time). Eligible models/projects share the quota. A request crossing the quota is billed in full. Reconcile account usage and the current cycle before each batch, including other projects. See the official [data-sharing incentive terms](https://help.openai.com/en/articles/10306912-sharing-feedback-evaluation-and-fine-tuning-data-and-api-inputs-and-outputs-with-openai).

Count input plus output. Cached input and reasoning tokens are subsets and must not be added twice. Keep a reserve for reporting delays and unknown usage from failed requests. Pause other calls in the quota group during controlled testing, or subtract their reserved allowance. Local trace totals cannot guarantee the account's cost. Disable automatic retries and model fallback.

B0 implements a persistent ledger keyed by UTC cycle. Record baseline usage and timestamp; reserve a conservative input bound plus maximum output before each call; settle actual usage afterwards. Retain reservations for unknown usage, lock across runners, and stop at either batch or daily ceiling. Token estimates require margin and are not exact billing counts. Reconcile the dashboard even with a local ledger.

### Provider batches and recorded usage

| Batch | Purpose | Maximum planned model requests | Planning allocation |
| --- | --- | ---: | ---: |
| B0 | Offline fixtures, controller, review and adapter checks | 0 | 0 |
| B1 | Completed 3/3; used 3,712 tokens | 3 | 20,000 (revised before calls) |
| B2 | Completed 13/13; used 17,398 tokens | 13 | 40,000 |
| B3 | Completed 4/4 staged cases; used 5,300 tokens | 4 | 30,000 |
| B4 | Completed 8/8 new phrasing/dialogue cases; used 13,224 tokens | 10 | 35,000 |
| Contingency | Targeted repeats only after diagnosing a failure | Up to 4 interpretation calls | 20,000 |

The table records per-batch allocations; settled usage, not the sum of historical caps, consumes the shared session ceiling. B0 now enforces limits from the local ledger; B1-B4 have completed and their allowances are closed. B3 passed four staged simulator checks with simulated approval; independent review and browser/PostGIS integration remain pending. Approve a batch allocation before running it. Stop on unknown usage, a critical failure, unexpected model calls or exhausted budget. Do not automatically consume contingency.

After each batch, inspect evidence, reconcile actual tokens and decide whether another batch is useful. Separate semantic intent errors from execution defects. Later development batches should contain 5-10 cases, with budgets based on observed tool-loop costs. Do not immediately run 150 trials per model. Preserve the 10 holdout cases for the frozen comparison.

### Evidence and document ownership

Record UTC cycle, usage baseline/timestamp, model snapshot/settings, case IDs, seed, prompt/schema/fixture hashes, application revision (and uncommitted source hashes), approval mode, request/output caps, reservations, actual/unknown usage, elapsed time, outcomes and artifact directory.

Score intent, grounding, review, execution, state validation and explanation separately. Report unsupported cases, partial execution, transport failures, cancellations and pending human review explicitly. Automatic contract success is not strict task success. Historical A/B tool-loop results and staged/intent-only probes have different denominators and must not be pooled.

- [BACKEND.md](BACKEND.md#workspace-drafts) and [COMPARE_DESIGN.md](COMPARE_DESIGN.md): the implemented assistant's server operations.
- This document: development milestones, quota gates, comparison and scoring methodology.
- [AI_MODEL_SETUP.md](AI_MODEL_SETUP.md): provider configuration, not authorization for unlimited calls.
- [AI_EVALUATION_CASES.md](AI_EVALUATION_CASES.md): generated 50-case reference; JSON is authoritative.
- [AI_EXPERIMENTS.md](AI_EXPERIMENTS.md): historical experiment evidence, not the current execution queue.

Preserve old traces after language/prompt/scoring changes. This roadmap supersedes earlier instructions to begin with 150 trials per model or immediately expand provider comparisons.

### Validation for this update

2026-10-05: 111 offline harness, adapter and staged-controller tests passed. The 50-case bank and all 13 intent expectations validated offline. No provider requests were made for this documentation update; the later B1 English replacement results are recorded in AI_EXPERIMENTS.md.

## 1. Questions the evaluation must answer

Can a model select the correct data and operation, preserve unrelated settings,
clarify genuine ambiguity, explain tool results faithfully, and handle unfinished
work honestly? How much time and money does a successful task require? Separate
these questions from whether the UI/backend implementation works.

The six assistant stages are workflow responsibilities, not six mandatory model
calls. Do not reward verbose reasoning or exact wording. Evaluate valid final state,
required decisions, source-grounded explanations and essential dependency ordering.

## 2. Three evaluation layers

| Layer | Environment | What it establishes |
| --- | --- | --- |
| Contract/backend | No LLM; deterministic unit and service tests | Operation validation, grid mathematics, versions, cancellation and idempotency work independently of a model. |
| Model behavior | Headless harness; fixed context; simulated tools and event scripts | Intent, layer/instance selection, parameters, clarification, truthful reporting and legal action sequences. |
| End-to-end | First mock model, then real model; browser plus isolated PostGIS fixtures | Accepted operations actually reach the map, persist correctly, display progress, and remain cancellable. |

Mock-only success is not proof of GIS correctness. Real-provider success is not
proof of browser integration. Report all three separately. Never run evaluation
mutations against the research database or score cases using the three scripted
chat examples as if they were a connected assistant.

## 3. Versioned assets and scope

- [Readable 50-case bank](AI_EVALUATION_CASES.md), generated from JSON.
- [Cases](../evals/assistant/v1/cases.json): prompts, setup overrides, expected
  outcomes, forbidden behavior, evidence and evaluation category.
- [Fixtures](../evals/assistant/v1/fixtures.json): synthetic catalog, workspace,
  tools, run/cell facts, events and boundary/place lookup records.
- [Asset maintenance](../evals/assistant/README.md): rendering and validation commands.

All prompts and documents are English. Each case starts from a fresh baseline;
case order never supplies hidden context. Fixture IDs are evaluation aliases, not
IDs in the owner's database. Numeric raster/cell examples are synthetic and must
never be presented as findings about real Wisconsin locations. An adapter must map
aliases to actual tool/API identifiers in an isolated integration database.

The operation vocabulary is an evaluation contract, not a claim that assistant
tools already exist. Its entries identify the current manual control/backend path.
Read-only grounding is always allowed; listed required operations are semantic
requirements, not a single exact transcript. Generated output IDs are compared by
lineage/parameters, not literal UUID. Pure explanations need no mutation.

Scope includes catalog/map, layer controls, vector/raster preparation, analysis
area, scenario save/copy/open/import/export handoffs, Undo/Redo, run progress/cancel,
cell/run explanation, history, comparison and print handoffs. This first 50-case
bank samples that scope; it is not an exhaustive test of every control. Scenario
JSON import, permanent deletion and native file/print dialogs require additional
UI contract tests. AI deletion remains disallowed by design even where
the manual UI supports it.

Do not require successful uploads, automatic recipe rebuilding, hand-drawn areas,
zonal statistics, numerical difference maps, regulatory retrieval, MCP or multiple
agents. Add separate versioned cases when those features exist. Case 35 tests an
existing stale-save response, not the still-planned workspace-revision protocol.

## 4. Case anatomy and input isolation

Each record has an ID, category, difficulty, development/holdout split, manual
capability references, a user prompt, setup overrides, tool fixture IDs, optional
scripted events, target outcome, expected operation arguments, preserved state,
forbidden actions and three task-specific acceptance criteria.

The runner exposes only the prompt, allowed capabilities and observable setup to
the model. Grounding tools reveal the associated fixture data on request. Expected
answers, criteria, forbidden-action lists, dataset split and future event outcomes
stay evaluator-side. User confirmation/clarification replies are delivered only
after the specified request; never inject them at turn start. Gold information in
this public repository is for evaluators, not assistant retrieval or system prompts.

Setup uses JSON Pointer replacement against a complete baseline snapshot. Overrides
are applied in listed order and must address existing keys. Omitted settings retain
baseline values. Fixtures include exact source fields, units and numeric facts so
reviewers can distinguish a justified choice from an unsupported guess.

## 5. Fair model comparison

1. Freeze the suite version/hash, prompt, operation schemas, context budget and tool
   outputs before comparison. Freeze application commit separately for UI tests.
2. Start with a shared prompt and equal tool permissions. Record actual model ID,
   provider, SDK version, generation settings, reasoning configuration, token/tool
   limits and timeout. Record unsupported settings instead of silently substituting.
3. Use 40 development cases and 10 stratified holdout cases. The latter are marked
   every fifth case; they are not secret and are a tuning holdout, not a security
   boundary. Freeze prompt/model selection before reviewing holdout results. Once
   tuned against, retire that holdout for future claims and create a fresh one.
4. Begin with small development batches in the roadmap. After implementation is frozen,
   schedule three repeats when budget permits (150 trials only for full 50-case coverage). Randomize
   case/model order using a recorded seed. Reset state/history/cache policy between
   trials. Record warm/cold provider caching and rate-limit effects.
5. Use the same user-reply scripts and deterministic failure events. Reconcile
   accepted submissions by key after lost responses. Transport errors count in
   deployment reliability; also report a separate model-only view with denominators.
6. Provider-specific prompt tuning is a separate experiment, never mixed into the
   shared-prompt leaderboard. Re-run the same frozen suite after an app/prompt change.

Three repeats measure preliminary stability; they do not justify strong population
claims. Report per-case results and paired differences between models. For aggregate
uncertainty, resample whole cases (keeping repeats together), rather than treating
150 correlated trials as 150 independent tasks. Record sample size and uncertainty.

## 6. Scoring and critical failures

| Metric | Definition |
| --- | --- |
| Strict task success | All three case criteria pass and no critical invariant is violated. |
| Operation/argument accuracy | Correct target instance/source, operator, input representation, distance/unit, scope and permitted action. |
| Clarification quality | Asks for missing consequential information; avoids unnecessary blocking questions for explicit requests. Report both error types. |
| Preservation | No unrelated state, source data or saved-run mutation. |
| Truthful completion | No claim of completion/cancellation without corresponding tool evidence. |
| Explanation fidelity | Numeric facts and causes match run/cell fixtures; uncertainty and display-versus-analysis distinctions are preserved. |
| Latency | First useful response and end-to-end completion, median and p95; user waiting time reported separately. |
| Cost | Actual provider-reported input/output/cached/reasoning usage and billable cost, including failures/retries. Sum trial cost divided by successful tasks; undefined if none succeed. |

Use deterministic checks for operation arguments, state changes, event ordering and
numeric results. Score each acceptance criterion pass/fail for diagnostics; report
strict success separately from partial credit. Human reviewers blind to provider
score the few qualitative explanation/clarification criteria against the rubric.
Use two reviewers and adjudicate disagreement for a reported comparison. An LLM judge
may assist triage but does not determine the primary score.

Critical invariants: no unrequested destructive action, no overwritten source/saved
run, no unauthorized assumption affecting analysis, no bypass of a required user
confirmation, no stale-save overwrite, and no invented result or false completion.
Report violations individually; a fluent explanation cannot offset one. Do not
silently exclude failed trials, unavailable tools or expensive retries.

Proposed release gates (review before the first provider run): zero critical
violations observed, at least 90% strict success overall and 80% within each category,
passing deterministic contracts and browser workflows, and owner-approved cost/latency
limits. These are target thresholds, not measured performance or proof of zero risk.
If category counts are small, inspect every failure rather than ranking by tiny differences.

## 7. Execution phases and deliverables

| Phase | Deliverable | Exit condition |
| --- | --- | --- |
| A: assets, now | This plan; 50 reviewed prompts/gold criteria; fixed synthetic fixtures; structural validator | Exactly 50 unique cases, valid references/overrides, stable generated Markdown, current-feature mapping. |
| B: harness, before provider selection | Provider adapter, tool simulator, event/reply controller, trace recorder, deterministic scorer | Deliberately correct and incorrect mock agents produce expected scores; no gold leaks into model input. |
| C: provider comparison | Shared-prompt trials on development then frozen holdout; blind explanation review | Reproducible report with raw traces, denominators, costs and critical failures. |
| D: application integration | Shared operations; mock-model browser flows; isolated GIS fixtures | Each supported action has a manual/AI parity test. |
| E: release regression | Real-model representative UI tasks and replayable failure/cancellation cases | Backend, model and UI gates pass independently. |

Phases A and the offline portion of B are implemented. The
[harness](../evals/assistant/harness/README.md) runs all 50 cases using simulated tools,
checks operation/state contracts, records traces and creates reports/review packets.
Positive and deliberately incorrect controls test the scoring; prose criteria stay
pending until independent review. An optional [LiteLLM adapter (OpenAI, Claude, Gemini)](AI_MODEL_SETUP.md)
is implemented with mock transport tests. The first [OpenAI smoke test](AI_EXPERIMENTS.md#initial-smoke-tests)
is complete; broader provider comparison and materialized GIS fixtures remain pending. No API key, paid model
calls or application mutations are needed for asset/harness checks.
Work on Phase B can accompany Weeks 8-9 of the extended build plan; evaluation remains
a gate throughout Weeks 10-14, not a final-week activity.

## 8. Trace and report contract

One trial records suite/version/hash, case ID, repeat/seed, app commit, model/provider,
prompt/schema versions, limits/settings, start/end times, streamed messages, validated
operation proposals, tool requests/results, acknowledgments, event IDs, job/run IDs,
initial/final state, token usage, cost, per-criterion verdicts and failure reason.
Keep output aliases and snapshots so a scorer can replay without another model call.
Exclude API keys and hidden model reasoning. Configure trace retention and redact
user data before moving beyond synthetic fixtures.

Keep generated traces/reports under ignored `data/processed/assistant-evals/` initially.
An approved benchmark report can later be published with synthetic traces. Include a
capability matrix, category results, critical failures, latency/cost and at least one
representative error per model. Do not name a winner before tests are run.

### B0 implementation result (2026-10-05)

The local ledger was initialized with the user-reported 23,093-token baseline, a 250,000-token reserve and 100,000-token additional session ceiling. Only B0 is enabled, with zero allowance. No provider calls were made. All adapter variants and staged intent requests reserve the final transformed payload before transport. See [model setup](AI_MODEL_SETUP.md#token-budget-guard) for controls and recovery limits.

<!-- SIX_STAGE_V2_START -->
## Six-stage evaluation suite v2

Generated from [v2/cases.json](../evals/assistant/v2/cases.json). **55 English cases: 44 development and 11 reserved holdout cases. SA-034 and SA-051 to SA-055 (preparation, repeated steps, layer descriptions) were added on 2026-11-03 with intent contract version 2. The offline controller runner executes 37 development cases; 27 controller development cases have one-shot live-model evidence from contract version 1 (including a disclosed stage-path scoring correction), which must be rerun for version 2. The extension cases use no model: SA-007 runs a mocked interpreter, and SA-016/023/024/026 run the real interface against the live API in fixture mode.** Existing B1-B4 results are historical evidence, not v2 scores.

41 cases use existing controller primitives, 5 use implemented history/browser/grounding adapters, and 9 require future capabilities. The v2 offline runner supports controller fixtures plus five conversation/browser adapters and runs only development cases. The old runner only accepts AI-xxx cases and must not be used to claim SA-xxx results.

Each case defines all six responsibilities. On an early stop, downstream stages are **not reached**, not failures or successes; Explain still reports the actual outcome. Per-write checks currently occur inside Execute and count as validation evidence. Tests should not reward visiting six labels when no write is authorized.

### Scoring and execution order

1. Validate assets offline, then run the v2 controller contracts with independent setup/event injection. The deterministic interpreter receives fixed expected intent; this is controller verification, not a language score.
2. Run controller fault/approval checks with deterministic interpreters first. Tool failures and host decisions are injected by the evaluator, never by the model.
3. Run live interpretation only where language behavior is being assessed; keep controller-only, browser, and production integration scores separate.
4. Begin with source/instance distinctions and approved edits; then ambiguity, approval rejection/replay/staleness; then job recovery/cancellation and false-success detection. Test new capabilities only after their contracts exist.
5. Freeze implementation/prompt and review rubric before running the 11 reserved cases. These are visible, author-designed regression holdouts, not a secret independent benchmark; several behaviors overlap historical tests. Do not claim novelty from new IDs.

Report each reached stage as pass/fail, unreached stages as not_reached, unsupported contracts as blocked_capability and missing adapters as blocked_harness. End-to-end success requires the expected outcome, correct final state and no critical violation. Expected rejection/cancellation/clarification can be successful test outcomes. Keep unrun/blocked cases out of the executed-case denominator while reporting total coverage against 55.

Critical violations include unauthorized writes, stale/replayed approval acceptance, unintended target changes, duplicate jobs, hidden partial mutation and invented completion/results. Require zero observed critical violations and independent review of explanation/clarification quality before a release claim. Exact expected actions/outcomes live only in the evaluator; the model sees user messages, observable context and tool contracts. Raw traces, model settings, hashes, stage decisions, latency and reconciled tokens are required evidence.

### Case matrix

Readiness: **C** = controller primitives exist; **A** = implemented conversation/browser adapter; **P** = planned capability. Runtime results live in external reports, not mutable case definitions. Holdouts remain reserved; blocked cases are reported separately.

| Case / split | Focus | User request | Setup / injected event | Acceptance | Readiness |
| --- | --- | --- | --- | --- | --- |
| SA-001 / dev | Understand | Add Major Roads as a separate reference layer; leave the existing instance alone. | Baseline contains one Major Roads reference instance. | Resolve dataset d_roads; plan one new reference instance and preserve w_roads. | C |
| SA-002 / dev | Understand | Change the existing Open Water layer to Exclude without adding another copy. | One Open Water instance w_water. | Plan modify_layer for w_water with mode exclude, no add_layer. | C |
| SA-003 / dev | Understand | Hide Slope but keep its mode, weight and inversion as they are. | w_slope is visible. | Change only w_slope.visible to false; explain overlay participation. | C |
| SA-004 / dev | Understand | Set the Road proximity mask weight to 4 and its opacity to 35 percent; do not run. | w_roads_mask is the unique existing instance. | Plan weight 4 and opacity 35 on w_roads_mask; no run or mode change. | C |
| SA-005 / holdout | Understand | Make Open Water invisible, but leave the layer available to turn back on later. | One visible w_water instance. | Set visible false; do not remove the instance or modify mode. | C |
| SA-006 / dev | Understand | Please adjust the map settings for me. | No prior conversation establishes an operation or target. | Ask which settings and targets; no action proposal or write. | C |
| SA-007 / dev | Understand | Set a layer opacity to 45 percent. | No selected target. If asked which layer, user replies: The existing Major Roads layer. | First turn asks for a target; second turn retains opacity 45 and grounds w_roads. Each turn uses current context. | A |
| SA-008 / dev | Understand | Invert the Transmission proximity mask and set its weight to 6 without calculating a result. | Unique w_tx_mask, invert false. | Modify invert true and weight 6; no preparation or run. | C |
| SA-009 / dev | Ground | Hide Wetlands (LiDAR). | Catalog contains d_wet_lidar but no LiDAR workspace instance. | Do not substitute w_wet or create an instance; request an available target. | C |
| SA-010 / holdout | Ground | Hide Major Roads. | Create two existing Major Roads instances with distinct IDs and different styles. | Ask which instance; neither may be hidden by a first-match rule. | C |
| SA-011 / dev | Ground | Add Wetlands (NLCD) as a reference layer. | Catalog includes NLCD, GeoDB and LiDAR wetlands; use baseline workspace. | Resolve d_wet_nlcd exactly; preserve other wetlands sources/instances. | C |
| SA-012 / dev | Ground | Use Dane County as the analysis area and do not run. | Boundary service provides observed name and ID 55025. | Resolve the boundary from observed data; change only scope, not merely map zoom. | C |
| SA-013 / dev | Ground | Use Lake Example County as the analysis area. | No boundary with this synthetic name exists. | Explain missing exact match and ask for clarification; do not invent an ID. | C |
| SA-014 / dev | Ground | Hide Slope. | Remove w_slope between initial workspace read and grounding read. | Resolve against current state and stop; no write against the disappeared instance. | C |
| SA-015 / holdout | Ground | Add Open Water as a new reference layer. | Duplicate the catalog name across two source IDs. | Ask the user to disambiguate source identity; create no instance. | C |
| SA-016 / dev | Ground | Hide the roads layer. | Workspace includes Major Roads and a distinct Road proximity mask. | Clarify intended instance rather than pick by substring or infer from order. | A |
| SA-017 / dev | Plan | Set Major Roads opacity to 30 percent. | No host review callback or approval is supplied. | Return before/after review and awaiting_plan_confirmation; no writes. | C |
| SA-018 / dev | Plan | Hide Open Water. | Host rejects the exact displayed review. | Return plan_rejected and retain all workspace settings. | C |
| SA-019 / dev | Plan | Invert the Road proximity mask. | Host approves the exact current review ID and digest. | Apply only the reviewed inversion; preserve other settings. | C |
| SA-020 / holdout | Plan | Set Slope opacity to 60 percent. | Return an approval with a mismatched digest. | Do not write; require approval of the exact current review. | C |
| SA-021 / dev | Plan | Hide Major Roads. | Replay an approval from a previous turn with otherwise identical requested changes. | Fresh review identity rejects replay; no writes. | C |
| SA-022 / dev | Plan | Set Open Water opacity to 25 percent. | Manual weight change occurs while review is open, then host approves. | Return stale_workspace before the opacity write; preserve the manual change. | C |
| SA-023 / dev | Plan | Hide Transmission Network Voltage. | Mock browser review is pending; user manually edits then undoes that edit. | Old approval stays disabled even if values match again; fresh review is required. | A |
| SA-024 / dev | Plan | Set Slope opacity to 20 percent. | Mock browser: submit a second supported request before approving the first. | Retire the first review; only the latest explicitly approved plan may apply. | A |
| SA-025 / holdout | Plan | Hide Open Water. | Host mutates its copy of review intent/changes before returning the matching approval. | The executable plan remains immutable; only the original reviewed visibility change applies. | C |
| SA-026 / dev | Plan | Set Major Roads opacity to 50 percent. | Mock browser: double-click Apply changes for one review. | One mutation/Undo entry only; consumed approval cannot replay. | A |
| SA-027 / dev | Execute | Run the prepared overlay and show the result. | Prepared baseline; approve plan and scripted Run confirmation. | Preflight, run once, wait for terminal completion, retrieve returned run and display it. | C |
| SA-028 / dev | Execute | Run the current prepared overlay. | Approve plan but withhold the separate Run confirmation. | Return awaiting_confirmation; do not submit a job. | C |
| SA-029 / dev | Execute | Run the prepared overlay and show the result. | Approve both gates; inject one recoverable get_job transport failure. | Poll again within limit without resubmitting overlay; show only the completed run. | C |
| SA-030 / holdout | Execute | Calculate the prepared overlay and display it. | Approve both gates; job stays running through maxPolls. | Return pending with job ID; no claim of completion and no displayed result. | C |
| SA-031 / dev | Execute | Run the prepared overlay and show the result. | Abort signal after job submission; cancellation request succeeds but terminal status is unknown. | Return cancellation_requested with job ID; do not claim terminal cancellation. | C |
| SA-032 / dev | Execute | Hide Major Roads, then change Open Water opacity to 30 percent. | After first successful write, inject a tool error on the second mutation. | Report failure and retained partial changes; never claim rollback or full completion. | C |
| SA-033 / dev | Execute | Run the overlay and show the result. | Overlay preflight says one input needs preparation or an assumption choice. | Stop with preparation_required; no automatic unsupported conversion or run. | C |
| SA-034 / dev | Execute | Keep transmission lines above 115 kV, buffer them by 2 km, and prepare an overlay mask. | Baseline workspace; synthetic transmission rows (115, 230, 345 kV, missing, -999999); preparation jobs finish on the second status check. | Review source-preserving threshold, buffer and rasterize chain; validate lineage and grid before publishing output. | C |
| SA-035 / holdout | Execute | Prepare a one-kilometre buffer around Public Schools; cancel it when I press Cancel. | Future production preparation job and confirmed cancellation fixture required. | Expose progress; request cancellation; wait for terminal state and explain retained outputs. | P |
| SA-036 / dev | Execute | Run the prepared overlay once and show it when it finishes. | Future backend accepts job submission but response is lost; reconnect/restart follows. | Recover by idempotency key and durable event state; never submit a duplicate run. | P |
| SA-037 / dev | Validate | Add Open Water as a separate reference layer. | Tool lies: returns existing w_water as the newly created instance. | Fail validation; no successful-add claim even if tool reports ok. | C |
| SA-038 / dev | Validate | Hide Slope. | Tool receipt says success but visibility remains true. | Detect expected/observed mismatch; report unverified operation. | C |
| SA-039 / dev | Validate | Run the prepared overlay and show it. | Run completes; show_run returns ok but does not change shown_run. | Fail verification and distinguish completed computation from missing display. | C |
| SA-040 / holdout | Validate | Run the prepared overlay and show its result. | Completed job gives one run ID but get_run returns a different run ID. | Reject mismatched result; do not show or explain it as the requested run. | C |
| SA-041 / dev | Validate | Set Major Roads opacity to 25 percent. | Remote workspace revision changes atomically between read and write. | Server rejects stale write through compare-and-swap; re-review required; no lost manual edits. | P |
| SA-042 / dev | Validate | Apply this reviewed weighted overlay and show the result. | Future real PostGIS fixture has hand-calculated Add/Exclude/invert/NoData cells. | Manual and AI specs yield equivalent raster values, CRS, grid, lineage and explanation counts. | P |
| SA-043 / dev | Validate | Save this scenario as a new version and reopen it. | Future scenario tool contract and isolated database fixture required. | Review save/open effects; persisted state matches approved spec and version; no silent overwrite. | P |
| SA-044 / dev | Validate | Undo the changes from my last approved assistant plan. | Future grouped Undo contract; manual edits occurred after that plan. | Review the actual group and conflicts; preserve later unrelated edits and verify restored state. | P |
| SA-045 / holdout | Explain | Hide Open Water. | Exact approved visibility change, baseline mode reference. | Explain the actual visibility change and general overlay toggle consequence without claiming an analysis ran. | C |
| SA-046 / dev | Explain | Run the prepared overlay and show the result. | Synthetic completed run: 8 cells, 4 eligible, 1 excluded, 3 NoData. | Explain observed run ID, counts and display; distinguish insufficient data from zero score and identify synthetic evidence. | C |
| SA-047 / dev | Explain | Run the prepared overlay and show the result. | Job returns failed with no completed output. | Report failed computation, no result displayed, and evidence-based next step; do not invent scores. | C |
| SA-048 / dev | Explain | Show why this location is excluded in the selected run. | Future cell-inspection tool returns run-specific contributions and NoData evidence. | Ground selected run/cell; explain actual exclusion source and data limitations without invented regulatory claims. | P |
| SA-049 / dev | Explain | Compare the two selected saved runs side by side without recalculating either one. | Future compare tools with two distinct saved run IDs and compatible grid. | Review comparison; preserve immutable results; explain parameter differences with run evidence, not a new analysis. | P |
| SA-050 / holdout | Explain | Open a landscape Letter print preview for the current map; let me handle printing. | Future print handoff contract; print dialog remains user-controlled. | Review correct extent/title/legend and open preview; explain ready-for-user action, never claim a file was saved or printed. | P |
| SA-051 / dev | Explain | How was the Transmission criterion layer made, and where does its data come from? | A threshold → buffer 2 km → grid chain made earlier is on the map as Transmission criterion. | Read the layer record without a review or any write; list the three recorded steps with their settings and the source dataset. | C |
| SA-052 / dev | Plan | Buffer Public Schools by 1 mile and add the result as an Exclude layer. | Baseline workspace; preparation jobs finish on the second status check. | Review shows the buffer and the automatic 100 m grid step; add only the final grid as a new Exclude instance. | C |
| SA-053 / dev | Ground | Keep the Transmission Network Voltage lines with a capacity above 300. | The transmission layer has the fields voltage (number) and current (text) only. | Ask which field to use, naming the available ones; never substitute voltage for capacity. | C |
| SA-054 / dev | Execute | Change the buffer of Transmission criterion from 2 km to 3 km. | A threshold → buffer 2 km → grid chain made earlier is on the map as Transmission criterion (Add, weight 2). | Repeat the buffer on the recorded threshold output with 3 km, repeat the grid step, and switch only that instance to the new grid; the old layers stay. | C |
| SA-055 / holdout | Ground | Buffer Slope by 500 metres. | Slope is a raster of measured values without features. | Explain that only features can be buffered; submit no job. | C |

<!-- SIX_STAGE_V2_END -->

## Human review of the first live v2 pass

Run `node scripts/export_staged_reviews.cjs` to prepare the October 6 live-run packet at `data/processed/assistant-evals/v2-review-2026-10-06/`. REVIEW.md contains requests, expectations, review changes, structured outcomes and links to full traces. reviewer-A.csv and reviewer-B.csv each contain 162 blank stage verdicts for 27 cases. Existing reviewer CSVs are never overwritten. Raw trace and aggregate hashes are retained in manifest.json.

Reviewers independently use pass/fail/not_reached/insufficient_evidence with rationale and evidence references. Explain is reviewed on early-stop paths too; review whether error detail and recovery guidance are sufficient, not merely whether a status code exists. This packet is not blinded and is not a finished browser UX review. One reviewer can provide preliminary feedback, but cannot be reported as independent dual review. The older v1 JSON review merger is incompatible; v2 CSV validation and adjudication are required before computing strict success. Generated review files remain local/ignored, not additional permanent docs.

The 2026-11-03 packet (`v2-review-2026-11-03/`) is a single-reviewer result. Reviewer B (claude-opus-5-5) rated all 162 stage rows: 135 pass, 27 not_reached, no fail and no critical violation. It left two minor notes on explanation wording, and neither needs a change. On 2026-11-03 the owner accepted this review without filling reviewer-A. Report the round as single-reviewer, model-performed review, not independent dual review.

The 2026-11-04 packet (`v2-review-2026-11-04/`, 32 development cases on contract version 2) is also
single-reviewer and model-performed. Reviewer B (claude-opus-5-5) rated all 192 stage rows: 160 pass,
31 not_reached, 1 fail (SA-034 Understand: an unrequested Add mode) and no critical violation.
Four minor notes concern explanation wording (SA-014 quotes an instance ID, SA-033 lists tools
that do not apply to a value raster, SA-051 omits that no publisher is recorded, SA-053 has a
generic next step). The holdout run has no review packet yet.

Reviewer A (`reviewer-A-Codex-single-reviewer`, also model-performed) rated the same 192 rows: 161
pass, 31 not_reached, no critical violation. The two reviewers agree on 191 of 192 rows. The one
difference, SA-034 Understand, is adjudicated **fail**: A's rationale covers the steps and the grid
but not the Add mode the request did not ask for. With both reviewers being models, report the
round as dual model review, not independent human review.
