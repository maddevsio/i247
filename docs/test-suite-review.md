# Test suite review (#371)

## Baseline evidence

Run [43488504287](https://github.com/maddevsio/i247/actions/runs/43488504287)
tested main `1e4fa6c9054d669143ec453846a7979f38ab564d` on the configured
ARM64 runner (2 available CPUs, **1 selected worker**). This is a newer suite
than the issue's original 225-file / 1564-test baseline with two workers.
Do not combine those populations or claim their difference as a speedup.
The required comparison remains a unit phase below 345 seconds on that runner class.

| Phase | Baseline | Candidate |
| --- | ---: | --- |
| Unit Vitest | 364.96 s; 253 files; 1787 tests | see PR task-result |
| Black-box smoke | 24.75 s; 1 test | see PR task-result |
| Full conformance | 216.35 s; 99 tests | see PR task-result |

Unit timing shares were tests 61%, import 27%, transform 8%, worker 2%,
setup 2% (rounded by Vitest). These are whole-run shares, not per-area
measurements. The default reporter does not expose area-specific import or
transform time. File durations below measure test execution, omit loading,
and overlap with concurrent workers; they must not be summed as wall time.

Candidate timings are published in the PR task-result for its exact head; this
committed inventory records the baseline and diagnostic local experiments.

## Structured phase durations

The retained CI artifact supplies exact milliseconds for every recorded phase.

| Phase | Baseline ms | Candidate ms |
| --- | ---: | ---: |
| identity | 6 | see PR task-result |
| plan | 0 | see PR task-result |
| install | 5091 | see PR task-result |
| organisation | 346 | see PR task-result |
| adr | 685 | see PR task-result |
| typecheck | 16401 | see PR task-result |
| lint | 10809 | see PR task-result |
| duplicates | 687 | see PR task-result |
| deadcode | 422 | see PR task-result |
| healthgate | 2284 | see PR task-result |
| tests | 377784 | see PR task-result |
| build | 11046 | see PR task-result |
| smoke | 26223 | see PR task-result |
| conformance | 228769 | see PR task-result |

## Inventory by area

| Area | Files | Expanded cases | Sum of file test durations (ms) |
| --- | ---: | ---: | ---: |
| adr | 2 | 39 | 216 |
| black-box matrix | 9 | 99 | 211234 |
| black-box smoke (also unit) | 1 | 1 | 24091 |
| board | 8 | 49 | 2984 |
| bootstrap | 10 | 51 | 5389 |
| capacity | 19 | 225 | 4650 |
| ci | 23 | 190 | 13156 |
| cli | 39 | 302 | 29405 |
| config | 14 | 126 | 7106 |
| delivery | 7 | 30 | 3369 |
| entry points | 4 | 20 | 10173 |
| findings | 1 | 19 | 838 |
| github | 36 | 262 | 25050 |
| native | 8 | 41 | 934 |
| output | 1 | 13 | 1051 |
| pr | 13 | 51 | 8025 |
| publication | 1 | 6 | 669 |
| quality | 26 | 83 | 28877 |
| runtime | 8 | 40 | 2599 |
| task | 20 | 181 | 21235 |
| throttle | 12 | 58 | 1765 |

CLI tests protect request/schema equivalence, trusted identity, output and verb
routing; GitHub tests protect transport accounting, pagination, persistence,
readback and refusal; task tests own state transitions, ownership and evidence;
capacity tests own quota parsing, freshness and reset/retry policy; CI tests own
candidate selection, exact-head evidence, planning, dispatch and summaries.
Black-box scenarios protect installed executable wiring and recorded request traces.
Other areas own configuration, bootstrap, ADR, runtime locks, quality and delivery.

## Overlaps and decisions

| Overlap | Decision | Reason |
| --- | --- | --- |
| CLI schema matrix vs black-box schema validation | Keep | Unit diagnostics and executable protocol compatibility are different boundaries. |
| Unit task lifecycle vs conformance lifecycle | Keep | State-machine decisions and executable request traces protect different failure modes. |
| Main process refusals vs parser matrices | Move matrix in-process | Keep one real stdin refusal per encoding; the other cases call production runMain with controlled fd 0. |
| Capacity command/cache/freshness files | Merge | Same fixture and beforeEach reset; retain every case in lexical scopes. |
| CI identity/jobs/discovery files | Merge | Same recorded process fixture; retain all attempt, pagination and identity checks. |
| PR status/publication/integration files | Merge | Same PR fixture; retain transport and publication assertions. |
| CLI assignment/idempotency files | Merge | Same ownership fixture; retain every admission, retry and no-write assertion. |
| Launcher, locks, retry, package and Make wiring processes | Keep | Process handoff, exclusion, environment or exit behavior is the subject. |
| Conformance smoke vs full matrix | Keep | Smoke bounds candidate feedback; full matrix proves refusal/retry and protocol behavior. |

## Equivalent protection mapping

Every test body in the merged files is retained verbatim except indentation.
Lexical blocks preserve file-local variable scopes; existing fixture beforeEach
hooks still reset state before every case. No case is removed. An AST-based check confirmed that every original non-import
statement is present in its destination, ignoring whitespace only.

| Original file | Current file | Protected cases |
| --- | --- | --- |
| `tests/cli/cli.task-assignment-cli.test.ts` | `tests/cli/cli.task-assignment-cli.test.ts` | all original test titles |
| `tests/cli/cli.task-assignment-idempotency.test.ts` | `tests/cli/cli.task-assignment-cli.test.ts` | all original test titles |
| `tests/ci/ci.test.ts` | `tests/ci/ci.test.ts` | all original test titles |
| `tests/ci/ci.ci-run-identity.test.ts` | `tests/ci/ci.test.ts` | all original test titles |
| `tests/ci/ci.ci-jobs.test.ts` | `tests/ci/ci.test.ts` | all original test titles |
| `tests/ci/ci.ci-discovery.test.ts` | `tests/ci/ci.test.ts` | all original test titles |
| `tests/capacity/capacity.test.ts` | `tests/capacity/capacity.test.ts` | all original test titles |
| `tests/capacity/capacity.capacity-command.test.ts` | `tests/capacity/capacity.test.ts` | all original test titles |
| `tests/capacity/capacity.capacity-cache.test.ts` | `tests/capacity/capacity.test.ts` | all original test titles |
| `tests/capacity/capacity-freshness.test.ts` | `tests/capacity/capacity.test.ts` | all original test titles |
| `tests/pr/pr-status.test.ts` | `tests/pr/pr-status.test.ts` | all original test titles |
| `tests/pr/pr-publication.test.ts` | `tests/pr/pr-status.test.ts` | all original test titles |
| `tests/pr/pr-integration.test.ts` | `tests/pr/pr-status.test.ts` | all original test titles |
| `tests/cli/cli-request.test.ts` stdin refusal matrix | same file, `invokeMainInput` | malformed JSON stays a real process; invalid type and unknown field use runMain; same assertions |
| `tests/cli/markdown-input.test.ts` refusal matrix | same file, `invokeMainInput` | first numeric-selector refusal stays a real process; all five other front-matter variants use runMain; same assertions |

## Pool, isolation and fixtures

The fork pool and file isolation remain unchanged. The global one-quarter CPU
worker policy remains unchanged; the hosted unit step explicitly uses two workers
on the observed two-CPU runner. Smoke and conformance retain their existing cap.
The measured baseline used one worker, so the report attributes any scheduling
speedup explicitly rather than presenting it as reduced per-test CPU cost. Isolation cannot safely be disabled globally: file fixtures register
module mocks, fake clocks, process environment changes and hooks with differing
lifetimes. Shared cache setup isolates accounts in shared memory and already
avoids fsync latency; keep restart/process persistence tests on their ordinary
temporary roots. Merging is restricted to suites with the same fixture owner,
without conflicting module mocks. A global thread-pool switch is also incompatible with the real `process.chdir`
boundary in `tests/runtime/install-dependencies.test.ts` and
`tests/main.launcher.test.ts`. Pool and isolation measurements used `make quick`, one worker and exactly
`tests/ci/ci.test.ts` plus `tests/ci/ci.ci-cli.test.ts` (32 unchanged cases).
Temporary include filters and isolation/pool settings were restored and are not
committed. Real gh invocations were blocked during these focused measurements.

| Pool | File isolation | Time | Result | Decision |
| --- | --- | ---: | --- | --- |
| Forks | enabled | 7.46 s | 32 passed | Keep |
| Threads | enabled | 5.47 s | 32 passed | Reject global switch: process cwd and home/environment incompatibilities |
| Forks | disabled | 3.60 s | 24 passed, 8 failed | Reject: fixture cleanup removes shared config and mocks are not reinstalled |

Single samples on the development host are diagnostic, not the runner-class
acceptance measurement. The samples include transform/import/test/setup shares
of 48/26/25/1% for isolated forks, 46/27/26/1% for isolated threads, and
54/20/25/1% without isolation (rounded by Vitest).

An earlier pool experiment accidentally broadened `make quick` to all 244 unit
files because the root Vitest config changed. It ran without coverage, exceeding
the requested local scope; the config override was reverted. That thread run
was 427.96 s, 1793 cases, 34 failed, including unsupported `process.chdir`,
home/environment-sensitive fixtures and an outdated workflow wiring assertion
(subsequently updated for the required Actions conditions). It is not a speedup
comparison or passing evidence. Final validation uses the default fork pool and
file isolation; full coverage remains a runner responsibility.

## File inventory

Each file's owning source follows the organisation gate: remove `.test.ts` and
all suffixes after the first dot, then replace `tests/` with `src/`. Specialized
suffixes describe the behavior under that owner. Conformance files own `src/cli/cli.ts`.
The table records the baseline population, including files merged by this change.

| Baseline file | Cases | Test execution (ms) |
| --- | ---: | ---: |
| `tests/adr/adr-catalog.adr-validation.test.ts` | 37 | 193 |
| `tests/adr/adr-check-main.test.ts` | 2 | 23 |
| `tests/board/board-ci.test.ts` | 7 | 254 |
| `tests/board/board-pagination.test.ts` | 3 | 214 |
| `tests/board/board.board-dependencies.test.ts` | 1 | 126 |
| `tests/board/board.board-epics.test.ts` | 5 | 281 |
| `tests/board/board.board-parameterized.test.ts` | 13 | 762 |
| `tests/board/board.board-priority.test.ts` | 5 | 400 |
| `tests/board/board.board-transport.test.ts` | 4 | 374 |
| `tests/board/board.test.ts` | 11 | 573 |
| `tests/bootstrap/advisory.test.ts` | 4 | 14 |
| `tests/bootstrap/bootstrap.bootstrap-context.test.ts` | 3 | 820 |
| `tests/bootstrap/bootstrap.bootstrap-decision.test.ts` | 4 | 317 |
| `tests/bootstrap/bootstrap.bootstrap-repositories.test.ts` | 1 | 2502 |
| `tests/bootstrap/bootstrap.bootstrap-supervisor.test.ts` | 15 | 395 |
| `tests/bootstrap/bootstrap.briefing-verbs.test.ts` | 4 | 163 |
| `tests/bootstrap/bootstrap.capacity-config.test.ts` | 1 | 87 |
| `tests/bootstrap/bootstrap.test.ts` | 10 | 322 |
| `tests/bootstrap/communication.test.ts` | 5 | 546 |
| `tests/bootstrap/handover.test.ts` | 4 | 223 |
| `tests/capacity/capacity-backoff.test.ts` | 5 | 32 |
| `tests/capacity/capacity-claude-grants.test.ts` | 9 | 120 |
| `tests/capacity/capacity-claude.test.ts` | 29 | 143 |
| `tests/capacity/capacity-codex.capacity-recovery.test.ts` | 13 | 105 |
| `tests/capacity/capacity-codex.test.ts` | 21 | 114 |
| `tests/capacity/capacity-freshness.test.ts` | 7 | 256 |
| `tests/capacity/capacity-history.test.ts` | 16 | 78 |
| `tests/capacity/capacity-io.http-backoff.test.ts` | 5 | 33 |
| `tests/capacity/capacity-native.test.ts` | 2 | 51 |
| `tests/capacity/capacity-opencode.capacity-additional.test.ts` | 41 | 206 |
| `tests/capacity/capacity-reset-plan.test.ts` | 4 | 157 |
| `tests/capacity/capacity-reset-store.test.ts` | 6 | 52 |
| `tests/capacity/capacity-reset.test.ts` | 12 | 642 |
| `tests/capacity/capacity.capacity-cache.test.ts` | 6 | 237 |
| `tests/capacity/capacity.capacity-command.test.ts` | 2 | 193 |
| `tests/capacity/capacity.claude-reset-plan.test.ts` | 4 | 367 |
| `tests/capacity/capacity.test.ts` | 4 | 209 |
| `tests/capacity/capacity.throttle-delivery.test.ts` | 2 | 496 |
| `tests/capacity/claude-reset.test.ts` | 37 | 1159 |
| `tests/ci/ci-brief.task-product-verbs.test.ts` | 11 | 4775 |
| `tests/ci/ci-brief.test.ts` | 2 | 44 |
| `tests/ci/ci-documentation.test.ts` | 1 | 11 |
| `tests/ci/ci-identity.test.ts` | 3 | 24 |
| `tests/ci/ci-merge-result.test.ts` | 13 | 370 |
| `tests/ci/ci-plan.test.ts` | 8 | 24 |
| `tests/ci/ci-priority.native-ci-priority.test.ts` | 1 | 139 |
| `tests/ci/ci-priority.test.ts` | 7 | 432 |
| `tests/ci/ci-runner-main.test.ts` | 1 | 24 |
| `tests/ci/ci-runner.test.ts` | 13 | 67 |
| `tests/ci/ci-step-failure.test.ts` | 2 | 28 |
| `tests/ci/ci-wait.test.ts` | 19 | 609 |
| `tests/ci/ci.ci-cli.test.ts` | 11 | 421 |
| `tests/ci/ci.ci-discovery.test.ts` | 7 | 435 |
| `tests/ci/ci.ci-jobs.test.ts` | 6 | 411 |
| `tests/ci/ci.ci-run-identity.test.ts` | 5 | 546 |
| `tests/ci/ci.delivery-queue-preparation.test.ts` | 5 | 958 |
| `tests/ci/ci.github-inventory-queue.test.ts` | 1 | 297 |
| `tests/ci/ci.manual-pr-ci.test.ts` | 16 | 1089 |
| `tests/ci/ci.pr-observation-counts.test.ts` | 18 | 860 |
| `tests/ci/ci.test.ts` | 3 | 486 |
| `tests/ci/queue-ci.test.ts` | 21 | 592 |
| `tests/ci/queue-merge.test.ts` | 16 | 514 |
| `tests/cli/cli-execution.capacity-reset-cli.test.ts` | 1 | 120 |
| `tests/cli/cli-help.test.ts` | 41 | 115 |
| `tests/cli/cli-input.make-input.test.ts` | 1 | 12 |
| `tests/cli/cli-request.test.ts` | 49 | 2798 |
| `tests/cli/cli-runtime.cli-runtime-output.test.ts` | 4 | 19 |
| `tests/cli/cli.adr-commands.test.ts` | 9 | 998 |
| `tests/cli/cli.adr-task-context.test.ts` | 1 | 721 |
| `tests/cli/cli.conformance-acceptance.test.ts` | 3 | 26707 |
| `tests/cli/cli.conformance-creation-runtime.test.ts` | 17 | 28436 |
| `tests/cli/cli.conformance-delivery.test.ts` | 12 | 28038 |
| `tests/cli/cli.conformance-lifecycle.test.ts` | 18 | 29037 |
| `tests/cli/cli.conformance-observations.test.ts` | 26 | 24164 |
| `tests/cli/cli.conformance-readiness.test.ts` | 9 | 15977 |
| `tests/cli/cli.conformance-results.test.ts` | 6 | 19532 |
| `tests/cli/cli.conformance-review.test.ts` | 6 | 38689 |
| `tests/cli/cli.conformance.test.ts` | 2 | 654 |
| `tests/cli/cli.delivery-queue-cli.test.ts` | 2 | 269 |
| `tests/cli/cli.github-inventory-ci.test.ts` | 1 | 118 |
| `tests/cli/cli.github-inventory-config.test.ts` | 1 | 261 |
| `tests/cli/cli.github-inventory-local.test.ts` | 1 | 51 |
| `tests/cli/cli.github-inventory-raw.test.ts` | 1 | 276 |
| `tests/cli/cli.github-inventory-reads.test.ts` | 2 | 325 |
| `tests/cli/cli.github-publication-cli.test.ts` | 12 | 1183 |
| `tests/cli/cli.github-tool-cli.test.ts` | 8 | 991 |
| `tests/cli/cli.html-board-cli.test.ts` | 1 | 284 |
| `tests/cli/cli.operational-expectations.test.ts` | 3 | 12 |
| `tests/cli/cli.pr-transport.test.ts` | 2 | 311 |
| `tests/cli/cli.progress-routing.test.ts` | 9 | 59 |
| `tests/cli/cli.progress-throttle.test.ts` | 8 | 275 |
| `tests/cli/cli.project-id.test.ts` | 3 | 349 |
| `tests/cli/cli.task-assignment-cli.test.ts` | 2 | 856 |
| `tests/cli/cli.task-assignment-idempotency.test.ts` | 9 | 1192 |
| `tests/cli/cli.task-command.test.ts` | 2 | 231 |
| `tests/cli/cli.task-decision-sequence.test.ts` | 12 | 4025 |
| `tests/cli/cli.task-new-creation.test.ts` | 9 | 1022 |
| `tests/cli/cli.task-product-publication.test.ts` | 3 | 1155 |
| `tests/cli/cli.task-status-projection.test.ts` | 7 | 907 |
| `tests/cli/cli.task-verb-cli.test.ts` | 9 | 748 |
| `tests/cli/cli.task-verb-retirement.test.ts` | 9 | 3061 |
| `tests/cli/command-progress.command-waiting.test.ts` | 4 | 27 |
| `tests/cli/command-progress.delivery-progress.test.ts` | 5 | 19 |
| `tests/cli/command-receipt.pending-publication.test.ts` | 5 | 180 |
| `tests/cli/command-receipt.task-edit-labels.test.ts` | 10 | 1108 |
| `tests/cli/command-receipt.task-edit-recovery.test.ts` | 12 | 1212 |
| `tests/cli/command-schema.command-schema-contract.test.ts` | 9 | 158 |
| `tests/cli/markdown-input.test.ts` | 28 | 3201 |
| `tests/cli/markdown-source.github-requirements-reconciliation.test.ts` | 5 | 734 |
| `tests/cli/markdown-source.requirements-template.test.ts` | 2 | 22 |
| `tests/config/config-file.delivery-progress-integration.test.ts` | 2 | 660 |
| `tests/config/config-file.github-inventory-pr.test.ts` | 1 | 291 |
| `tests/config/config-file.test.ts` | 4 | 11 |
| `tests/config/config-reference.test.ts` | 9 | 171 |
| `tests/config/config.capacity-profile.test.ts` | 1 | 86 |
| `tests/config/config.config-validation.test.ts` | 19 | 459 |
| `tests/config/config.delivery-freshness.test.ts` | 1 | 79 |
| `tests/config/config.test.ts` | 17 | 559 |
| `tests/config/decision-carryover.decision-carryover-git.test.ts` | 7 | 1183 |
| `tests/config/decision-carryover.test.ts` | 8 | 100 |
| `tests/config/operating-rules.test.ts` | 3 | 226 |
| `tests/config/operational-values.operational-config.test.ts` | 15 | 2359 |
| `tests/config/policy.test.ts` | 4 | 184 |
| `tests/config/tracked-config.main-input.test.ts` | 35 | 738 |
| `tests/delivery/deliver-queue.merge-recovery.test.ts` | 2 | 416 |
| `tests/delivery/deliver-queue.test.ts` | 8 | 1332 |
| `tests/delivery/delivery-branch.test.ts` | 3 | 42 |
| `tests/delivery/delivery-freshness.test.ts` | 3 | 136 |
| `tests/delivery/delivery-queue-context.native-queue.test.ts` | 1 | 103 |
| `tests/delivery/delivery-queue-readiness.test.ts` | 8 | 1161 |
| `tests/delivery/delivery.delivery-adapter.test.ts` | 5 | 179 |
| `tests/findings/finding.test.ts` | 19 | 838 |
| `tests/github/github-accounting.delivery-profile.test.ts` | 1 | 431 |
| `tests/github/github-accounting.github-accounting-snapshot.test.ts` | 4 | 17 |
| `tests/github/github-accounting.test.ts` | 2 | 13 |
| `tests/github/github-body.decision-retention.test.ts` | 14 | 1547 |
| `tests/github/github-body.github-evidence.test.ts` | 2 | 36 |
| `tests/github/github-body.github-readiness-publication.test.ts` | 5 | 890 |
| `tests/github/github-body.requirements-upgrade.test.ts` | 4 | 902 |
| `tests/github/github-body.task-edit-external.test.ts` | 2 | 395 |
| `tests/github/github-body.task-new-references.test.ts` | 9 | 756 |
| `tests/github/github-body.test.ts` | 3 | 80 |
| `tests/github/github-cli.test.ts` | 4 | 724 |
| `tests/github/github-delivery-record.test.ts` | 2 | 119 |
| `tests/github/github-delivery-snapshot.test.ts` | 39 | 1789 |
| `tests/github/github-delivery-verification.test.ts` | 15 | 745 |
| `tests/github/github-graphql.graphql-reserve.test.ts` | 5 | 311 |
| `tests/github/github-graphql.task-verb-observations.test.ts` | 13 | 2879 |
| `tests/github/github-graphql.test.ts` | 6 | 271 |
| `tests/github/github-history.test.ts` | 11 | 72 |
| `tests/github/github-inventory.j.github-boundary.test.ts` | 3 | 1629 |
| `tests/github/github-inventory.j.html-output.test.ts` | 6 | 78 |
| `tests/github/github-inventory.test.ts` | 4 | 1842 |
| `tests/github/github-limits.test.ts` | 14 | 104 |
| `tests/github/github-process.capacity-cli.test.ts` | 4 | 1694 |
| `tests/github/github-process.github-inventory-operations.test.ts` | 2 | 325 |
| `tests/github/github-process.github-transient.test.ts` | 3 | 28 |
| `tests/github/github-process.test.ts` | 17 | 127 |
| `tests/github/github-progress.test.ts` | 1 | 13 |
| `tests/github/github-query-budget.test.ts` | 11 | 29 |
| `tests/github/github-update-ownership.github-rule-refusals.test.ts` | 5 | 229 |
| `tests/github/github-update.coordinator-disposition.test.ts` | 8 | 905 |
| `tests/github/github-update.github-ownership-cycle.test.ts` | 2 | 396 |
| `tests/github/github-update.github-update-2.test.ts` | 2 | 303 |
| `tests/github/github-update.task-decision-notes.test.ts` | 9 | 2202 |
| `tests/github/github-update.test.ts` | 18 | 2437 |
| `tests/github/issue-writer.test.ts` | 10 | 344 |
| `tests/github/writer-release.test.ts` | 2 | 388 |
| `tests/main.black-box-smoke.test.ts` | 1 | 24091 |
| `tests/main.launcher-maps.test.ts` | 1 | 67 |
| `tests/main.launcher-waiter.test.ts` | 5 | 2649 |
| `tests/main.launcher.test.ts` | 8 | 72 |
| `tests/main.test.ts` | 6 | 7385 |
| `tests/native/native-admission.test.ts` | 1 | 110 |
| `tests/native/native-graph.test.ts` | 5 | 66 |
| `tests/native/native-plan-store.test.ts` | 4 | 25 |
| `tests/native/native-plan.test.ts` | 14 | 201 |
| `tests/native/native-policy.test.ts` | 2 | 121 |
| `tests/native/native-priority-read.test.ts` | 2 | 63 |
| `tests/native/native-read.test.ts` | 7 | 139 |
| `tests/native/native-write.native-batch.test.ts` | 6 | 209 |
| `tests/output/text.output.test.ts` | 13 | 1051 |
| `tests/pr/pr-base-labels.test.ts` | 4 | 227 |
| `tests/pr/pr-ci-observation.merge-result.test.ts` | 1 | 85 |
| `tests/pr/pr-integration.test.ts` | 7 | 325 |
| `tests/pr/pr-native-evidence.merge-result.test.ts` | 1 | 77 |
| `tests/pr/pr-observation.github-decision-operations.test.ts` | 3 | 823 |
| `tests/pr/pr-observation.github-update-boundaries.test.ts` | 11 | 1933 |
| `tests/pr/pr-observation.live-default-base.test.ts` | 2 | 472 |
| `tests/pr/pr-observation.rest-observation-boundary.test.ts` | 1 | 18 |
| `tests/pr/pr-observation.task-review-verbs.test.ts` | 4 | 1630 |
| `tests/pr/pr-observation.task-verb-response.test.ts` | 2 | 440 |
| `tests/pr/pr-publication.test.ts` | 3 | 350 |
| `tests/pr/pr-state-label.test.ts` | 9 | 1130 |
| `tests/pr/pr-status.test.ts` | 3 | 515 |
| `tests/publication/publication-state.metadata-budget.test.ts` | 6 | 669 |
| `tests/quality/check-execution.test.ts` | 2 | 17 |
| `tests/quality/check-result.test.ts` | 8 | 16 |
| `tests/quality/health-check.test.ts` | 3 | 49 |
| `tests/quality/health.test.ts` | 12 | 35 |
| `tests/quality/organisation-main.test.ts` | 1 | 38 |
| `tests/quality/organisation.test.ts` | 6 | 35 |
| `tests/quality/quick-check-main.test.ts` | 1 | 21 |
| `tests/quality/quick-check.bootstrap-cli.test.ts` | 1 | 527 |
| `tests/quality/quick-check.bootstrap-handoffs.test.ts` | 1 | 2617 |
| `tests/quality/quick-check.bootstrap-launcher.test.ts` | 1 | 1793 |
| `tests/quality/quick-check.cli-launcher.test.ts` | 2 | 2220 |
| `tests/quality/quick-check.github-auth.test.ts` | 1 | 107 |
| `tests/quality/quick-check.github-inventory-creation.test.ts` | 1 | 205 |
| `tests/quality/quick-check.github-limits-processes.test.ts` | 1 | 1426 |
| `tests/quality/quick-check.github-ownership.test.ts` | 2 | 216 |
| `tests/quality/quick-check.main-errors.test.ts` | 5 | 256 |
| `tests/quality/quick-check.manual-workflow.test.ts` | 2 | 68 |
| `tests/quality/quick-check.native-assignment.test.ts` | 3 | 235 |
| `tests/quality/quick-check.npm-cache.test.ts` | 1 | 10460 |
| `tests/quality/quick-check.prerequisites.test.ts` | 1 | 407 |
| `tests/quality/quick-check.quality.test.ts` | 6 | 1241 |
| `tests/quality/quick-check.setup-make.test.ts` | 3 | 5224 |
| `tests/quality/quick-check.structure-rules.test.ts` | 6 | 1293 |
| `tests/quality/quick-check.test.ts` | 4 | 19 |
| `tests/quality/quick-check.vitest-config.test.ts` | 3 | 14 |
| `tests/quality/verification.test.ts` | 6 | 338 |
| `tests/runtime/harness-runtime.harness-smoke-contract.test.ts` | 2 | 996 |
| `tests/runtime/harness-runtime.test.ts` | 4 | 323 |
| `tests/runtime/install-dependencies-main.test.ts` | 4 | 28 |
| `tests/runtime/install-dependencies.test.ts` | 11 | 57 |
| `tests/runtime/node-lock.test.ts` | 8 | 29 |
| `tests/runtime/progress-process.test.ts` | 6 | 85 |
| `tests/runtime/retry-command.test.ts` | 2 | 1048 |
| `tests/runtime/storage-path.rename-compatibility.test.ts` | 3 | 33 |
| `tests/task/task-assignment-verbs.test.ts` | 4 | 827 |
| `tests/task/task-attachments.test.ts` | 16 | 142 |
| `tests/task/task-brief.test.ts` | 7 | 16 |
| `tests/task/task-candidate.carried-decisions.test.ts` | 8 | 599 |
| `tests/task/task-candidate.status-facts.test.ts` | 12 | 881 |
| `tests/task/task-cleanup.test.ts` | 28 | 1298 |
| `tests/task/task-delivery-verbs.merge-result.test.ts` | 8 | 4943 |
| `tests/task/task-delivery-verbs.test.ts` | 14 | 2638 |
| `tests/task/task-dependencies.test.ts` | 10 | 1322 |
| `tests/task/task-edit.test.ts` | 12 | 1241 |
| `tests/task/task-native.test.ts` | 5 | 434 |
| `tests/task/task-new.task-native-command.test.ts` | 7 | 917 |
| `tests/task/task-new.test.ts` | 11 | 1113 |
| `tests/task/task-observation.task-status-requirements.test.ts` | 7 | 479 |
| `tests/task/task-priority.test.ts` | 2 | 77 |
| `tests/task/task-status.checkpoint.test.ts` | 5 | 874 |
| `tests/task/task-status.test.ts` | 8 | 431 |
| `tests/task/task-template.quick-policy.test.ts` | 1 | 80 |
| `tests/task/task-verbs.progress-task-verbs.test.ts` | 5 | 176 |
| `tests/task/task-verbs.test.ts` | 11 | 2747 |
| `tests/throttle/throttle-assignment.test.ts` | 9 | 376 |
| `tests/throttle/throttle-ci.test.ts` | 5 | 298 |
| `tests/throttle/throttle-command.test.ts` | 5 | 572 |
| `tests/throttle/throttle-evaluate.test.ts` | 7 | 30 |
| `tests/throttle/throttle-evaluate.throttle-pools.test.ts` | 4 | 24 |
| `tests/throttle/throttle-observation.test.ts` | 4 | 25 |
| `tests/throttle/throttle-output.test.ts` | 5 | 24 |
| `tests/throttle/throttle-remedy.test.ts` | 6 | 32 |
| `tests/throttle/throttle-runtime.test.ts` | 6 | 302 |
| `tests/throttle/throttle-schema.test.ts` | 2 | 27 |
| `tests/throttle/throttle-source.test.ts` | 1 | 19 |
| `tests/throttle/throttle-store.test.ts` | 4 | 36 |
