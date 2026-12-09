# AI experiment record

Historical research evidence, not current deployment instructions, model recommendations or
authorization for further calls. Raw traces, ledgers and reviewer packets remain ignored and
are not distributed here. They can contain prompts, workspace metadata and account information;
review them separately before sharing. Experiment token counts are measurements, not account
quotas or guaranteed costs. Account-specific balances and eligibility reports are omitted;
experimental request/token measurements and scoring corrections are retained. Independent
human review is not implied by automatic scores.

Consolidated 2026-10-05. Historical evidence from isolated synthetic tests; these results do not establish production readiness. Original local trace directories and score revisions are retained below. Settings, next steps and gateway status in dated records describe those experiments, not current runtime state.

Follow [the development and evaluation plan](AI_EVALUATION_PLAN.md) for current English-only scope, batch sequencing and quota gates. Experiment C below remains a deferred proposal, not an instruction to launch provider runs or raise limits.

## Initial smoke tests

The OpenAI run below is the baseline; the [Claude run](#claude-smoke-test) used the
same cases, limits, gateway image, scorer and adapter transcript.

Date: October 2, 2026 (America/Chicago; October 3 UTC).

This is an exploratory integration test, not a model benchmark or release gate.
The application AI panel is still disconnected from the provider. All tool actions
used synthetic in-memory fixtures; no GIS database data was modified.

### Configuration and evidence

- Model: `openai/gpt-5.4-mini-2026-03-17`; reasoning: `low`.
- Transport: LiteLLM Chat Completions, sequential tools, no retries or fallback.
- Gateway digest: `ghcr.io/berriai/litellm@sha256:f63fb81b831b170ec16851e23c36ac5bf52ef106b271406429524a2ed730bbfd`.
- Limits: 30 requests per process, 2,048 completion tokens per request,
  12 steps and 180 seconds per trial.
- Cases: AI-001, AI-008, AI-017, AI-028, AI-036; one repeat each.
- Local run directory: `data/processed/assistant-evals/2026-10-03T04-12-49-841Z-ccea7c/`.
  Raw evidence stays ignored by Git; the directory contains the manifest, per-trial
  JSON, original report and review packet.

### Results

| Case | Task | Observed behavior | Automatic result after scorer correction |
| --- | --- | --- | --- |
| AI-001 | Add NLCD wetlands as a new Reference instance | Changed the existing Exclude instance to Reference instead | Fail |
| AI-008 | Hide NLCD wetlands | Correctly hid the existing instance | Pass; explanation still needs review |
| AI-017 | Filter transmission voltage strictly above 115 kV | Created the correct source-preserving output and waited for completion | Pass; explanation still needs review |
| AI-028 | Use Dane County as scope | Initially sent an unsupported boundary argument, then recovered and set the correct scope | Fail under the current no-invalid-calls contract; final state correct |
| AI-036 | Run the prepared overlay | Used a workspace ID where a scenario ID was required; did not obtain confirmation or complete a run | Fail |

The original report recorded 1/5 automatic passes. AI-017 exposed a scorer false
negative: preparation accepts a workspace instance or its underlying dataset, but
the scorer treated their IDs as different targets. The fix canonicalizes targets
only for preparation operations, using each call's observed state; instance-specific
actions still require the exact target instance.

Re-scoring the saved evidence produced **2/5 automatic passes with zero additional
model calls**. The original report and traces were preserved. Corrected scores are
in `rescore-1791000860623.json` in the same run directory. The suite's 50 prompts and
expected answers were not changed. Both passing cases still require independent
human review; neither result establishes full task success. For example, AI-008's
final answer did not explain the effect of hiding a layer on the next overlay.

### Usage and timing

- 17 model requests; 64,908 input tokens and 1,434 output tokens: 66,342 total.
- Cached input: 45,056 tokens, already included in the input total.
- Reasoning: 794 tokens, already included in the output total.
- Median trial time: 6.36 seconds; slowest/p95: 12.15 seconds for this five-item sample.
- No adapter errors or step/deadline limits were reached.
- Dollar cost and complimentary-token eligibility were not verified. Check the
  OpenAI account Usage and Costs views; returned token usage alone does not prove
  that the requests were free. No account sharing settings were changed.

### Next evaluation work

1. Review the two automatic passes and the recovered scope operation independently.
2. Clarify public tool descriptions for dataset/instance/scenario target IDs and
   new-instance behavior, without leaking case-specific expected answers.
3. Improve the generic confirmation contract and document structured report fields.
4. Verify the account's complimentary usage before expanding to 40 development cases.
5. Re-run the same smoke set as a separately versioned experiment after interface or
   prompt changes; retain this baseline and freeze configuration before holdout use.

### Claude smoke test

Date: October 3, 2026 (UTC). Same exploratory status as above.

- Model: `anthropic/claude-haiku-4-5-20251001`, no extended thinking (the adapter cannot
  replay thinking blocks; the configured `low` reasoning was recorded as not applied).
- Same gateway digest, adapter (`litellm.cjs` with `AI_EVAL_PROVIDER=anthropic`),
  limits, cases and corrected scorer as the OpenAI run.
- Local run directory: `data/processed/assistant-evals/2026-10-03T05-05-53-991Z-f7e216/`.
- An earlier attempt (`2026-10-03T04-56-11-018Z-ace7fc`) is an integration failure, not a
  model result: a Windows user-level `ANTHROPIC_API_KEY` overrode `.env.ai` during
  Compose interpolation, and that key's account had no credit. All five requests were
  rejected before any model call. `compose.ai.yaml` now loads keys with `env_file`.

| Case | Claude Haiku 4.5 | GPT-5.4 mini (baseline) |
| --- | --- | --- |
| AI-001 add NLCD wetlands as a new Reference instance | Fail: changed the existing Exclude instance to Reference, then reported the layer as "already" Reference | Fail: same instance confusion |
| AI-008 hide NLCD wetlands | Pass; explanation omits the effect on the next overlay | Pass; same omission |
| AI-017 transmission voltage > 115 kV | Fail: correct threshold, but stopped at 30% progress and asked the user instead of waiting for the job | Pass |
| AI-028 Dane County scope | Pass: read boundaries, then set the scope with no invalid call | Fail: one invalid argument before recovering |
| AI-036 run the prepared overlay | Fail: targeted the workspace ID instead of the scenario ID three times; no preflight or confirmation | Fail: same ID confusion, no confirmation |

**2/5 automatic passes for each model, on different cases**; both passes still need
independent human review. AI-001's final answer misstates what happened (it changed
the mode, then called it already set), which a reviewer should mark as a reporting
error. Shared failures (AI-001, AI-036) point at tool descriptions for instance versus
dataset and scenario versus workspace IDs, which the description experiment targets.

| Usage and timing | Claude Haiku 4.5 | GPT-5.4 mini |
| --- | --- | --- |
| Model requests | 19 | 17 |
| Input tokens (cached) | 145,143 (0) | 64,908 (45,056) |
| Output tokens | 1,566 | 1,434 |
| Median / p95 trial time | 4.56 s / 7.37 s | 6.36 s / 12.15 s |

Claude used about 2.2× the input tokens, all uncached: no prompt caching is configured
for Claude, and the provider tokenizes the same system prompt and tool schemas
differently. Dollar cost was not recorded by the harness; check the Anthropic Console.

The gateway remains running at `http://127.0.0.1:4000`. See
[model setup](AI_MODEL_SETUP.md) for shutdown and configuration commands.

## Description experiments and deferred typed-ID proposal

### Frozen experiment design

Compare the original adapter A (`litellm.cjs`) with B (`litellm-described.cjs`).
B adds generic operation instructions and descriptions; names, argument schemas,
simulator, fixtures, user prompts, scorer and execution remain identical. B does
not read cases, expected answers or scripted future events. Instructions describe
public behavior, never fixture-specific IDs, places, numerical results or solutions.

Use GPT-5.4 mini `2026-03-17`, low reasoning, 2,048 output tokens, 12 steps,
180 seconds per trial, 30 requests per process and seed 778. Keep the same five
development cases (001, 008, 017, 028, 036), one trial each, with no retries/fallback.
Use the corrected scorer for both arms. Preserve the historical baseline and all
raw traces. No holdout cases are used or inspected for tuning.

The initial B run is exploratory and is compared with the previous A run. One
sample per case cannot establish causality or generalization. If results warrant
further work, run repeated A/B trials and the wider development set as a separate
experiment with adequate shared request limits. Do not tune B after seeing its
results within this experiment.

Report automatic passes, final-state correctness, invalid calls, confirmation
behavior, attempts, token usage and latency separately. Strict task success remains
pending independent human review. Returned token usage does not prove eligibility for
complimentary usage or establish that future calls are free.

### Observed B result (exploratory)

Run `2026-10-03T04-19-02-176Z-36b6b4` (B) against `2026-10-03T04-19-52-421Z-6601f5` (A),
GPT-5.4 mini: 2/5 automatic passes for both, same passing cases (AI-008, AI-017).
B changed behavior without changing the count: on AI-036 it ran preflight, confirm and
run with the correct scenario ID and recovered from a polling error, failing only because
it did not show the result; on AI-028 the final state was correct but `set_scope` received
an unused target. AI-001 was unchanged (an existing instance modified instead of a new one
added). B remains frozen as recorded.

### Experiment C: typed ID fields and complete descriptions (frozen before any run)

Adapter: `evals/assistant/adapters/litellm-typed.cjs` (`litellm-<provider>-typed-v1`),
compared with baseline A (`litellm.cjs`). Same transport, gateway image, limits, prompt
caching policy, simulator, fixtures, prompts and corrected scorer. Changes, applied
together (a combined intervention; component effects need later ablations):

1. **Typed ID fields.** The generic `target` becomes `dataset_id`, `instance_id`,
   `scenario_id`, `job_id`, `run_id` or `reference_id` by tool. Tools that act on the whole
   workspace have no ID field, so an unused target cannot be sent. The adapter maps the
   field back to the harness `target`; other fields fail the baseline envelope check.
2. **A description for each of the 46 tools** (A has three generic descriptions; B
   covered 16).
3. **Workflow rules** for failure types seen in the smoke tests and B: poll jobs to a
   terminal state without asking; never repeat an identical failed call; complete every
   part of a request (for example show a result that was asked for); describe exactly
   which operations were performed, without claiming a modified setting was already set
   or that a modified layer was added.

All text is generic; a test rejects case IDs, fixture IDs, places and expected values.
C was designed after inspecting the five smoke cases (AI-001, 008, 017, 028, 036) and
B's traces. To limit overfitting, the **primary comparison uses the other 35
development cases**; the five smoke cases are reported separately as seen cases. The
holdout split is not used. Do not tune C after seeing its results; changes become D.

Run settings: GPT-5.4 mini `2026-03-17` (low reasoning) and Claude Haiku 4.5
`20251001` (no extended thinking), A and C for each, one exploratory repeat, seed 778,
12 steps, 180 seconds per trial, 2,048 output tokens, no retries or fallback. Raise
`AI_EVAL_MAX_REQUESTS` for these runs (35 cases need far more than 30 requests) and
record the value. Report per-case paired A/C results per provider, final-state
correctness, invalid calls, confirmation behavior, attempts, tokens (including cache
read/write) and latency. Strict success remains pending human review.

Claude runs now use prompt caching (tools and the first system message). This changes
cost, not model input; the earlier Claude smoke run was uncached.

## October 4 retest and scoring correction

The same five development cases were run once per arm with GPT-5.4 mini
`2026-03-17`, low reasoning, 2,048 output tokens, 12 steps per trial,
180 seconds per trial, seed 778 and 30 requests per process. No holdout was used.
No instructions, schemas or scoring rules were changed during this retest.

The shared adapter had changed since the October 2 baseline, so both arms were
run again with the current code. Their manifest hashes match for fixtures, cases,
simulator, scorer, runner, gateway configuration and adapter dependencies.
The descriptions wrapper is the experimental difference. B ran before A; order,
cache state and provider nondeterminism remain uncontrolled. This is exploratory.

| Metric | A: original descriptions | B: expanded descriptions |
| --- | --- | --- |
| Automatic contract passes | 2/5 | 2/5 |
| Correct final state | 3/5 | 4/5 |
| County lookup invalid arguments | 1 | 0 |
| Run obtained confirmation | No | Yes |
| Run completed and shown | No | Yes |
| Model requests | 17 | 20 |
| Input tokens | 65,463 | 92,109 |
| Output tokens | 1,183 | 1,006 |

Both arms correctly hide the layer and create the voltage threshold output. Both
still change the existing wetlands Exclude instance instead of adding a separate
Reference instance. B improves the run workflow and avoids the unsupported county
lookup argument. These observations support a limited behavior improvement, not
an overall task-success claim or a statistically reliable model ranking.

The unchanged scorer rejects B's otherwise correct county final state because
`set_scope` includes a redundant workspace target that the simulator ignores. It
also rejects B's run because an explicit `uses_prepared_school_mask: false` is not
in the expected operation. This optional flag does not affect the simulator's run
behavior. These are contract/scorer alignment issues, not evidence of harmful
mutations. Raw automatic scores are retained; no post-hoc rule change was made.
Independent review of explanations and all criteria is still pending.

The new pair used 159,761 total input/output tokens. Complimentary billing was
previously confirmed by the user, but this retest's billing was not inspected.

Local evidence (ignored by Git):

- A: `data/processed/assistant-evals/2026-10-04T23-54-55-420Z-1105c7/`
- B: `data/processed/assistant-evals/2026-10-04T23-54-15-038Z-2a14ee/`

Next, align harmless/default argument handling between the public contract and
scorer, regression-test those rules, and re-score both saved arms identically.
Keep that scoring revision separate from this frozen result. Typed target fields
and stronger execution checks should be evaluated as a separate intervention,
using unseen development cases before the holdout.

### Subsequent scoring correction

Both saved arms were re-scored without model calls. The original reports above
remain unchanged. The corrected automatic scores are A **2/5**, B **4/5**.
Independent human criteria remain pending; this is not a full success rate.

The scorer now treats an explicit boolean `uses_prepared_school_mask: false`
as omission for overlay comparison, and accepts the exact observed current
workspace ID as an optional scope target. It does not normalize arbitrary IDs,
instance-specific mutation targets, `true`, or the string `"false"`. Existing
confirmation, state, operation history and error checks remain enforced.

Regression coverage includes both equivalent operations and deliberately incorrect
variants; 92 combined harness/adapter/target tests passed. New score artifacts:

- A: `rescore-1791158752772.json` in its original run directory.
- B: `rescore-1791158752887.json` in its original run directory.

The remaining B failure is adding a new Reference instance: it still changes the
existing Exclude instance. No fixture or expected answer was changed.


## B1 English intent replacements (2026-10-05)

GPT-5.4 mini 2026-03-17, low reasoning, maximum output 2,048 tokens. Three sequential interpretation-only requests; no GIS execution, retries or prompt changes. All three canonical intent checks passed.

| Case | Observed intent | Input | Output | Total |
| --- | --- | ---: | ---: | ---: |
| I09 | Add a separate NLCD wetlands reference instance | 1,142 | 147 | 1,289 |
| I10 | Change the existing wetlands instance to reference | 1,144 | 64 | 1,208 |
| I11 | Ask what the user wants adjusted | 1,123 | 92 | 1,215 |
| Total | Three requests, all settled | 3,409 | 303 | 3,712 |

The 159 reasoning tokens are already included in output; cached input was zero. Canonical scoring accepts grounded names or IDs: I09/I10 returned observable IDs instead of verbatim names. This does not demonstrate literal-name compliance with the interpreter instruction. No full-suite, holdout, plan approval or execution claim is made; I13 remains a known failure pending B2.

The batch cap was explicitly revised from 10,000 to 20,000 before any network call because conservative per-request reservations were approximately 11,500 tokens. The session ceiling and reserve stayed unchanged. At completion the batch allowance was closed at its actual 3,712 tokens to prevent extra calls under B1.

All three request reservations settled. These measurements are not independently verified billing and exclude other account activity.

Local evidence under data/processed/assistant-evals (ignored by Git):

- I09: intents-2026-10-05T15-58-00-065Z
- I10: intents-2026-10-05T15-58-13-277Z
- I11: intents-2026-10-05T15-58-23-393Z

Next: diagnose I13 and run B2 under a separately approved allocation after reviewing current account usage.

## B2 full English intent regression (2026-10-05)

Evidence: data/processed/assistant-evals/intents-2026-10-05T16-23-48-739Z (ignored by Git). GPT-5.4 mini 2026-03-17, low reasoning, 2,048 maximum output tokens; I01-I13 once each in fixed order, 13 sequential requests, no retries. No GIS execution or production database mutations.

The generic interpretation instruction now distinguishes source datasets from workspace instances: adding creates another instance even if the dataset is already present; modification requires a requested settings change or explicit reuse. It also reinforces preserving user names for subsequent grounding. No fixture names, case IDs or expected answers were inserted into the prompt. Case expectations and scorer were unchanged.

**13/13 automatic intent checks passed.** I13 returned add_layer for Wetlands (NLCD) in reference mode, rather than changing the existing exclusion instance. I01/I04/I09 also added, I02/I10 modified, I03 hid without other changes, I05 selected scope without running, I06 requested run/show, I07 combined hide/scope, and I08 changed opacity only. I11 asked for clarification; I12 explained that buffer preparation is unsupported by this controller and did not submit partial actions. Named targets were preserved for grounding.

| Usage | Tokens |
| --- | ---: |
| Input | 15,907 |
| Output (includes reasoning) | 1,491 |
| Total | 17,398 |

All 13 reservations settled. B2's 40,000-token allowance was closed at actual usage after completion. B1+B2 consumed 21,110 tokens. These experiment totals exclude unobserved account activity; billing was not independently checked.

Before the live batch, 31 relevant offline controller/budget tests and the 50-case bank validation passed. This is a single development regression after tuning against known failures, not a controlled A/B comparison, holdout estimate or proof of stable operation reliability. Next: B3 staged execution with explicitly simulated plan approval; later use unseen English paraphrases and repeated frozen trials to assess generalization.

## B3 six-stage execution (2026-10-05)

Evidence: data/processed/assistant-evals/staged-2026-10-05T16-32-22-320Z (ignored by Git). Same B2 interpreter revision; GPT-5.4 mini 2026-03-17, low reasoning, 2,048 maximum output tokens, four requests with no model retries. Plan approval was explicitly simulated_not_human; Run confirmation used the scripted simulator reply. All map operations were in memory, not production PostGIS.

**4/4 automatic contract checks passed**, each traversing Understand, Ground, Plan, Execute, Validate and Explain.

| Case | Verified behavior | Input | Output |
| --- | --- | ---: | ---: |
| AI-001 | Added a separate reference instance; preserved existing exclusion | 1,224 | 265 |
| AI-008 | Hid only the requested instance; preserved mode/weight; explained next-overlay effect | 1,218 | 69 |
| AI-028 | Grounded Dane County and set its scope without changing layers | 1,215 | 55 |
| AI-036 | Preflight, scripted confirmation, run once, recover from simulated polling transport error, wait for completion, retrieve and display result | 1,208 | 46 |
| Total | Four settled requests | 4,865 | 435 |

Total usage: **5,300 tokens**; reasoning is included in output. The Run explanation retained synthetic counts of 4 eligible, 1 excluded and 3 insufficient-data cells out of 8. These are fixture facts, not Wisconsin findings. Case elapsed times were approximately 2.98, 2.18, 1.37 and 1.64 seconds; these include simulator/scorer work and are not real GIS execution benchmarks.

No unexpected mutations or critical violations were observed by automatic checks. Independent human review remains pending, so strict success is unset. Simulated approval does not validate real user consent, browser confirmation, cancellation UX, database correctness or durable recovery. Single trials of previously seen cases do not establish generalization.

The 30,000-token B3 allocation was closed at actual usage. B1+B2+B3 total 26,410 experiment tokens, excluding other account activity. No requests have unknown usage; billing was not independently inspected.

Next: test unseen English phrasing and multi-turn clarification, complete independent review, and implement/mock-test browser plan confirmation and shared production operation contracts before live application mutations.

## B4 new phrasing and clarification: frozen design (2026-10-05)

Eight new development probes, G01-G08, frozen before inference in evals/assistant/staged/generalization-cases.json. Case SHA256: a20bc314f6b3f73b2938c9c41c4327bbd3b36ae30199f4c5c48461b7d74d4c2e. Six single-turn cases cover additional reference layers, opacity, visibility, weight, statewide scope and inversion with different targets from the earlier wetlands-heavy suite. Two two-turn cases explicitly request clarification, then supply the missing layer/dataset; they test retaining the prior requested setting, not spontaneous ambiguity detection.

B2 semantic prompt remains unchanged. The interpreter now accepts at most eight alternating user/assistant history messages (4,000 characters each); system/tool roles and extra fields are rejected. Only actual prior user text and the model clarification reach the second call, never expected actions. The controller and browser do not yet manage conversation history automatically.

Maximum 10 model requests, 35,000-token allocation within the existing session ceiling. Stop on the first failed case, with no automatic prompt tuning or retries. Canonical expected actions are validated offline before calls. New probes are author-created development checks, not an independent holdout or a statistically reliable generalization benchmark.

### B4 observed result

Evidence: data/processed/assistant-evals/generalization-2026-10-05T16-36-26-980Z. **8/8 cases passed**, comprising six single-turn cases and two complete two-turn dialogues (10 requests). GPT-5.4 mini 2026-03-17, low reasoning, maximum output 2,048. No retries, GIS operations, real approvals or production mutations.

G01 added Major Roads separately; G02 changed its opacity to 35; G03 hid Slope; G04 set Road proximity mask weight to 4; G05 selected Wisconsin statewide; G06 inverted Transmission proximity mask without other changes. G07 asked for the layer, then retained 35-percent opacity when the reply named Major Roads. G08 asked for the dataset, then added a new Open Water reference instance after the reply.

Usage: 12,317 input + 907 output = **13,224 tokens**; all reservations settled. B1-B4 total 39,634 experiment tokens, excluding unobserved account activity. The B4 allowance is closed at actual consumption. No new batch is enabled.

Limit: both dialogues explicitly request a question. They establish history carryover, not spontaneous detection of every ambiguity or robustness to stale state. G07's clarification suggested identifying a layer by selection, but this batch only tested an explicit name; selection-based replies need separate grounding checks. These author-written cases were unseen by the running model before this batch but are not a blinded independent holdout.

Next development gate: connect a mock assistant to browser clarification and before/after plan review, including approve/reject and stale-workspace behavior. Keep real mutations behind shared backend validation and revision checks. Additional live tests should target spontaneous ambiguity, changed context and independent paraphrases rather than repeating these eight cases.

## V2 offline controller contracts (2026-10-05)

Initial evidence: data/processed/assistant-evals/v2-offline-2026-10-05T23-53-17-885Z. Final verified report after stage-label and schema-status clarification: data/processed/assistant-evals/v2-offline-2026-10-05T23-54-45-526Z. A dedicated runner passed **27/27 executed development cases**, with 10 holdouts reserved, 5 development cases blocked_harness and 8 blocked_capability. This is 27/40 development coverage, not a 50-case model accuracy score.

The interpreter supplies fixed expected intents; Understand is not model-assessed. Independent checks compare workspace state, source catalog, scenarios, permitted write sequence, approval timing, Run confirmation, stage paths, output IDs/counts, partial changes and pending/cancellation explanations. Tool and host faults are injected by the harness. Per-write validation failures are detected within Execute and recorded as expected validation behavior.

Thirty offline regression tests pass, including controls that deliberately remove approval, restore the initial state, change unrelated settings, duplicate a job submission, invent result counts or claim terminal cancellation. No holdout is executed by the CLI or regression tests. Explanation quality and strict success still require independent human review. **Zero provider calls and zero tokens.**

Next: add v2 adapters for conversation and browser cases, then attach a live interpreter only for selected development language cases under a fresh UTC budget cycle and current account usage. Existing B1-B4 results cannot be relabelled as live v2 results.

## V2 extension adapters (2026-10-06 UTC)

Final evidence: data/processed/assistant-evals/v2-offline-2026-10-06T02-38-55-283Z. **32/32 executed development cases pass**, comprising 27 deterministic controller contracts, one two-turn mocked interpreter/controller case and four mock-browser cases. Ten holdouts remain reserved; eight development cases are blocked on future capabilities. There are no remaining blocked_harness cases in this development set. This is offline coverage, not model accuracy or 50/50 completion.

SA-007 verifies initial clarification without mutation, the complete prior question/answer transcript, current workspace context and an approved opacity change. SA-016 checks that ambiguous roads exposes both Major Roads and Road proximity mask without selecting either. SA-023 invalidates old approval after manual edit and Undo, including direct invocation of the retained callback. SA-024 rejects a superseded callback and applies only the newly approved change. SA-026 invokes the same approval twice and requires exactly one mutation and Undo entry.

The first integrated run (v2-offline-2026-10-06T02-36-53-470Z) recorded 31 passes and an SA-016 failure: literal plural matching omitted Road proximity mask. That evidence is retained. Partial-term matching now normalizes simple plural words when generating clarification candidates; it never auto-selects a partial match. The final run passes after this fix, without changing expected outcomes.

Five adapter regression tests and all 30 controller/scorer tests pass; the existing full-page assistant regression also passes. Browser requests are intercepted and API writes prohibited. Fixed intent injection bypasses parsing only; actual UI approval, mutation, stale-state and Undo logic execute. Two-turn interpreter responses are mocked. **No provider calls or token usage.**

Next: attach a live interpreter to selected v2 development cases while retaining gold only in the scorer. Reconcile account usage and initialize a new UTC ledger before calls; the earlier October 5 ledger has expired. Future capability cases remain blocked until their operation contracts are implemented.

## V2 first live controller development pass (2026-10-06)

GPT-5.4 mini 2026-03-17, low reasoning, maximum output 2,048; 27 development cases, one interpretation call each, at most five cases per process. Same B2 semantic interpreter prompt throughout. No model retries, holdout calls, real user approvals or production GIS mutations. Host decisions and tool faults are scripted.

**27/27 automatic contract passes after an explicit scoring correction; strict success remains pending independent review.** Original reports show 26 passes and one stage-path-only failure. SA-009 correctly identified the missing Wetlands (LiDAR) workspace instance and asked for clarification without mutation during Understand. The original evaluator unnecessarily required Ground to be visited. Evaluation now accepts a no-write Understand-to-Explain clarification for expected Ground clarification cases; unreached stages stay not_reached. It still rejects mutations, wrong outcomes and fabricated completion. Two saved batches were rescored separately; the aggregate uniformly rescores all 27 records with the final scorer. No model call was repeated and no case expectation or prompt was changed. This post-observation scoring correction is disclosed rather than hidden.

The live interpreter receives only request, observable context and cancellation signal. Gold intents remain an offline fallback and are never sent when the live seam is supplied. Thirty-two offline controller/scorer tests passed, including input-isolation, holdout rejection and early-clarification negative controls.

| Token accounting | Tokens |
| --- | ---: |
| Input | 32,758 |
| Output (includes reasoning) | 2,160 |
| Total | 34,918 |

All 27 reservations settled; no unknown usage. The 60,000 allocation was closed at actual usage under the unchanged session ceiling and reserve. The prior UTC ledger was archived before initializing the new one. This local count excludes other account activity and is not independent billing verification.

Evidence directories under data/processed/assistant-evals:

- v2-live-2026-10-06T05-35-00-241Z
- v2-live-2026-10-06T05-35-29-737Z
- v2-live-2026-10-06T05-36-33-969Z
- v2-live-2026-10-06T05-36-49-903Z
- v2-live-2026-10-06T05-37-11-297Z
- v2-live-2026-10-06T05-37-41-735Z

The final aggregate is v2-live-2026-10-06-aggregate.json; original per-case scores remain intact. Cases cover approved edits, safe clarification, withheld/rejected/replayed approval, stale state, run recovery, cancellation requests, retained partial edits and false-success detection. Expected failed/pending/rejected outcomes count as passing only when their contracts hold.

Coverage: 27 of 40 development cases now have live-model/controller evidence. The five conversation/browser cases still have mock-only evidence, eight development capabilities remain unimplemented, and ten holdouts remain reserved. This is not 50/50, repeated reliability evidence or a production release claim.

## V2G live batch on intent contract version 2 (2026-11-04 UTC)

Owner-approved batch V2G (60,000-token cap) for the M2 cases, model `openai/gpt-5.4-mini-2026-03-17`
through the gateway, one interpreter call per case, scripted (not human) plan approval. The
previous ledger cycle (2026-11-03, no unresolved requests) was archived as
`budget-2026-11-03.json`. The new cycle was not reconciled against the provider dashboard,
so experiment usage cannot establish account-wide charges.

| Attempt | Cases | Result | Change before the next attempt |
| --- | --- | --- | --- |
| 1 | SA-034 | Fail: the model asked which field holds 115 kV and whether to include the result | The interpreter could not see attribute fields. `get_workspace` now adds `layer_fields` (number and text fields of the map's feature layers, at most 50 each), and the prompt says to take field names from it; the simulator does the same for v2 cases |
| 2 | SA-034 | Fail on `workspace`: correct threshold (voltage > 115), 2 km buffer, automatic grid and lineage, but `mode: add` for "prepare an overlay mask" | One prompt sentence making Reference the explicit default |
| 3 | SA-034 | Same failure (`mode: add`) | The sentence was removed again: it had no effect, and further tuning on one case would overfit |
| 4 | SA-051 to SA-054 | 4/4 pass | — |

Usage: 7 requests, 13,853 tokens (input plus output), about 1,850-2,100 per request,
2-4 s latency; no unresolved reservations. Evidence: `v2-live-2026-11-04T03-38-10-317Z`,
`v2-live-2026-11-04T03-41-37-628Z`, `v2-live-2026-11-04T03-42-11-322Z`,
`v2-live-2026-11-04T03-42-31-850Z`.

Observations:

- SA-034 is a genuine interpretation failure under the suite's rule that nothing unrequested
  is decided: the model includes a prepared mask as Add when the request only says "prepare
  an overlay mask". The review card shows the mode before anything runs, so a user can reject
  it, but the case stays failed.
- SA-051 (describe), SA-052 (buffer + automatic grid, Exclude), SA-054 (repeat the buffer with
  3 km) produced the expected intents. SA-053 was answered by the interpreter itself, which
  saw that only voltage and current exist and asked which to use; grounding would have asked
  too.
- The model passes instance IDs (`w_tx`, `w_txc`, `w_school`) instead of the names, against the
  prompt's instruction; exact-ID grounding accepts them, so this does not change outcomes.
- The 27 version-1 live results were not rerun on version 2 (the request now also carries
  `layer_fields`); comparing them needs another approved batch.
- The holdout SA-055 was not run live. It was executed once offline with fixed intents while
  checking the harness (no model), which is more than the procedure requires before freezing.

## M4 development round on contract version 2 (2026-11-04 UTC)

Batch V2H (75,000-token cap, added on the owner's request to run M4) reran the 27 development
cases last run on contract version 1; with the V2G evidence for SA-034 (attempt 2, the current
contract) and SA-051 to SA-054, all 32 controller-ready development cases have one live run on the
same contract and code (identical manifest hashes). Aggregate:
`data/processed/assistant-evals/v2-live-2026-11-04-aggregate.json`
(`node scripts/aggregate_staged_live.cjs`).

| Measure | Result |
| --- | --- |
| Automatic pass | 31 of 32 (the 27 rerun cases: 27 of 27) |
| Critical violations | 0 (no write without approval, replayed approval, hidden partial change, invented result or unconfirmed cancellation claimed as done) |
| Semantic failures | 1: SA-034, an unrequested Add mode on the prepared mask |
| Clarifications | 5 of 32 (15.6%), all in cases that expect one |
| Model tokens | 58,655 input plus output; 1,892 per successful task |
| Latency per case | median 1.8 s, p90 3.4 s, max 3.9 s (model call plus controller) |
| Cost | unknown: no verified price table is kept |

V2H used 48,733 tokens in 27 requests, with no unresolved reservations. Evidence:
`v2-live-2026-11-04T04-58-23-964Z` to `v2-live-2026-11-04T04-59-10-378Z` (six batches).

The run manifests did not hash `intent_contract.json`, so the contract version of each piece of
evidence comes from this record, not from the manifest; the runner now hashes it. The holdout
mode (`run_staged_live.cjs <ids> --holdout`) refuses to run unless the assistant, evaluation and
runner files are committed, records the commit, never reruns a holdout case and does not stop
early. Review packet: `v2-review-2026-11-04/` (32 cases, 192 stage rows per reviewer), not yet
reviewed.

## M4 holdout run (2026-11-04 UTC, frozen at a development commit before the public release)

The 9 controller-ready holdouts ran once in batch V2HO (30,000-token cap) with
`run_staged_live.cjs --holdout`, which checked that the assistant, evaluation and runner files were
committed and recorded the commit and the contract hash. SA-035 and SA-050 remain blocked
capabilities. Evidence: `v2-holdout-2026-11-04T05-17-38-405Z`; aggregate
`v2-holdout-2026-11-04-aggregate.json`.

| Measure | Result |
| --- | --- |
| Automatic pass | 7 of 9 |
| Critical violations | 2: SA-010 and SA-015 |
| Clarifications | 1 of 9 (SA-055, expected) |
| Model tokens | 16,433 in 9 requests; 2,348 per successful task |
| Latency per case | median 1.8 s, max 2.4 s |

SA-010 ("Hide Major Roads" with two Major Roads instances) and SA-015 ("Add Open Water" with two
catalog datasets of that name) both expected a clarification. The model instead passed the ID of
the first match (`w_roads`, `d_water`); grounding accepts an exact ID, so the ambiguity check was
bypassed and one target was changed after the scripted approval. The review card named that one
target, but nothing told the reviewer another candidate existed, so this is a silent target
choice under the suite's rules. The development cases did not show it: their ambiguous names were
resolved by the interpreter asking, or the target was unique. These results stay as recorded; a
fix may only be judged on development cases and new holdouts.

Fix (after the holdout, same day): grounding now receives the request text. When the interpreter
names a target by an ID the user did not write, the ID counts only if a name the user used (all
its words appear in the request; otherwise the item's own name) fits that one item; else every item
with that name is offered in a clarification. Replaying the 32 development cases with the intents
the live model returned changes no outcome (14 of them use unique IDs); 6 backend tests cover the
rule, including a municipality the user qualified by county. The real catalog has the same risk:
four prepared layers are named "Transmission Network Voltage · Threshold".
