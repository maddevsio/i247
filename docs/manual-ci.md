# Manual candidate CI

The [exact-candidate CI decision](adr/active/exact-candidate-ci.md)
records trigger and evidence policy. Use the following observation workflow.

For this repository's default configuration:

```sh
i247 ci-status --project i247 --sha <full-head-sha> --pr <number> --ref <feature-branch>
```

Use `ci-status --wait` to wait for a pending run. The i247 policy polls every
30 seconds; use this command for CI observation instead of ad hoc polling.

Read the returned `next` action:

- `verified-green`: reuse this exact-head result for task-impl, review and acceptance, including a merge run on an older base.
- `wait`: an applicable run is pending; wait for its event without another dispatch.
- `needs-ci`: if authorized, execute the suggested command once for this candidate.
- `manual-retry`: inspect the failed run and fix it before an explicit retry.
- `cancelled`: cancellation cause is unknown; inspect before an explicit retry.
- `superseded`: wait for the newer run on the same ref; do not retry the old run.
- `behind-main`: integrate the base and dispatch the new head; no old-SHA dispatch.
- `stale-merge-base`: retain head evidence; guarded delivery obtains current-base CI only for its candidate.
- `stale-head`: observe the current PR head before requesting CI.
- `unavailable`: reconcile missing facts; unknown is not green or permission to dispatch.

`ci-status --wait` follows its selected run to completion even when main moves.
The run's full head/base/merge identity and merge parents remain verified; base
movement does not invalidate its evidence for the unchanged head. Only `deliver`
and the delivery queue require the current base. They dispatch and wait for the
selected candidate's merge CI themselves, then recheck freshness before merging.
Other PRs keep their head evidence and independent decisions without another run.

Never cancel running PR checks by hand, including a run that looks hung; there is
no timeout exception. Configured job and step timeouts end stuck work. A new
dispatch is not a substitute for cancellation: GitHub does not expose the
cancellation actor or cause, and only a newer run on the same ref proves
supersession while other cancellation causes stay unknown. Behind-main refusal
applies to `head-contains-base` and conflicts; clean merge-result PRs need fresh
merge CI without a branch merge.

Status commands only observe. Suggested commands include generated SHA/ref/title
inputs. CI validates checkout/run/expected SHA and supplied PR identity before
installation. A moved ref fails validation rather than verifying a different head.
Only the configured workflow's current-attempt required jobs count. A verified
green run is reusable; an older successful attempt within a rerun is not.

After identity verification, actionlint validates the checked-out candidate's
`.github/workflows/*.yml`, including expression contexts. Dispatch runs main's
workflow, so this explicit validation catches invalid candidate workflows before
delivery. ShellCheck is disabled; this step checks workflow validity only.

CI always installs locked dependencies and runs the full gate. Structured
[results](ci-brief.md) and [cache behavior](npm-cache.md) explain diagnostics.

When onboarding, use the [shipped workflow](../.github/workflows/check.yml)
for runner selection, the CI_RUNS_ON fallback, job/step timeouts and artifact
retention. Choose available runner labels for the target repository, and configure
its workflow and required checks. See the [README installation note](../README.md)
for this repository's runner choice.

Native run/job timeouts appear in ci-status as failure reason `timed_out`, with
the existing exact-run retry command. Inspect the timeout before explicitly
retrying; observation never starts a run.

Project `ci` schema defaults are [generated from code](configuration.md#generated-schema-defaults).
`runners` describes workflow capacity; it does not register or select runners.
`precedence: cancel-when-saturated` counts queued and in-progress workflow runs
and applies priority cancellation/refusal only at capacity. `never` disables
precedence. Only identified queued ordinary runs can be cancelled; running work
is never interrupted. It cannot reserve a runner already occupied by ordinary work.

## Reserved delivery runner lane

`ci-dispatch --lane candidate` sends `runner_lane=candidate`; an omitted lane is
ordinary. `deliver-queue` uses the delivery lane for its selected candidate.
Ordinary merge runs verify the checked-out merge, ordered parents and recomputed
tree against their dispatched `expected_merge` / `expected_base` tuple, so a
later base movement does not fail identity. Candidate runs additionally require
the dispatched base to remain the current target branch tip.
The shipped workflow chooses the JSON label array in `CI_CANDIDATE_RUNS_ON` for
that lane and `CI_RUNS_ON` for ordinary dispatches and main pushes. Without the
candidate variable it falls back to `CI_RUNS_ON`, then `ubuntu-latest`, preserving
existing installations. Reservation requires configuring disjoint matching pools;
a shared label alone does not reserve capacity.

The live i247 runner labels are `Linux`, `arm64` and `i247-ci`; neither runner
has a `self-hosted` label. GitHub label matching is case-insensitive. The shared
fallback variable is `["linux","i247-ci"]`. To reserve disjoint pools, the
repository administrator must:

1. Verify the organization runner IDs and names (observed: `3072` is
   `i247-ci-01`, `3073` is `i247-ci-02`), then add one lane label to each:

   ```sh
   gh api orgs/maddevsio/actions/runners --jq '.runners[] | {id, name, labels: [.labels[].name]}'
   gh api --method POST orgs/maddevsio/actions/runners/3072/labels -f 'labels[]=i247-candidate'
   gh api --method POST orgs/maddevsio/actions/runners/3073/labels -f 'labels[]=i247-ordinary'
   ```

   Keep the existing labels. If runner IDs have changed, use the IDs from the
   first command for those exact names. These POST requests add labels without
   replacing the runner's other custom labels.
2. After the updated workflow lands, set the repository variables:

   ```sh
   gh variable set CI_CANDIDATE_RUNS_ON --repo maddevsio/i247 --body '["linux","i247-ci","i247-candidate"]'
   gh variable set CI_RUNS_ON --repo maddevsio/i247 --body '["linux","i247-ci","i247-ordinary"]'
   ```

   Ordinary CI must include `i247-ordinary`: leaving it at `["linux","i247-ci"]`
   would also match the candidate runner and defeat the reservation.

3. Let runs dispatched with the old broad labels drain before measuring. Dispatch
   only the selected delivery through the reserved lane; implementer new-head CI
   stays ordinary. Record the `check` job's `started_at - created_at` (not the
   workflow `run_started_at`, which can equal dispatch while still queued) for
   three consecutive deliveries. Record dispatch-to-job-start as well for AC-01.

This leaves one runner for ordinary work and one for serial delivery. It adds no
scheduler or gate; offline runners and candidate work already in progress remain
observable capacity limits. Runner labels and variables are admin changes, not
changes made by i247.

See [generated schema defaults](configuration.md#generated-schema-defaults)
for `delivery.freshness`. With a PR selector,
`ci-status` discovers the exact generated merge, head and base tuple. A dispatch
runs the branch workflow with `expected_merge` and `expected_base`, checks out
`refs/pull/N/merge`, and verifies identity before installation. The run title and
readiness evidence name all three revisions. Final conformance runs on that
candidate. A moved base needs only another CI run; the PR head and its task result,
review and acceptance stay unchanged. Conflicts still require an implementer.

Choose `delivery: { freshness: head-contains-base }` to retain head CI and the
requirement to merge the base into the branch. `--mode head` can inspect head CI
explicitly; it does not satisfy merge-result delivery policy.

## Selective phases

The required `check` job always runs. Its dependency-free `plan` phase diffs HEAD
against the merge base with `origin/main`. The repository's project policy lives
in `.ci-plan.json`: documentation and decision entries are exact paths or directory
prefixes ending in `/`. Only Markdown paths qualify. Configuration, examples,
source, tests, workflow and unclassified paths select all gates.

Selection requires a successful `check.yml` main-push run for that exact base.
Missing or failed observations select all gates. Pushes to main always run all
phases, including the full conformance matrix. Explicit exact-head `ci-dispatch`
also runs the matrix for a full plan whose head contains current `origin/main`, including code, configuration and
CLI-visible output changes. This is the factory's final candidate verification;
ordinary PR pushes do not automatically dispatch the matrix. Before delivery the
head must contain current main, and the existing delivery guard requires green CI
for that exact head. Heads proven behind main record conformance as skipped with
that reason. Unknown ancestry selects the matrix conservatively. After a base merge, rerun candidate CI so conformance tests
the integrated revision, rather than reusing either branch's earlier green.

`make quick` shares the phase-selection plan and
includes uncommitted and untracked paths; its code path uses related tests without
coverage, while hosted code runs retain full coverage and all quality gates.

Verified docs/ADR changes run organisation, decision validation and changed local Markdown link
validation. They skip typecheck, lint, duplicates, deadcode, healthgate, coverage
tests, build, dist smoke and full conformance. Each omitted phase is recorded as
`skipped: documentation` or `skipped: adr` in the structured exact-head result and
CI summary. `ci-status` preserves those statuses; they are never called passed.

Merge-result freshness retains an observation-to-merge race: GitHub's merge call
compares the PR head, without a base-SHA compare-and-swap. The adapter persists
the checked base before merge and compares it with the actual squash commit's
first parent afterward. A mismatch or unavailable proof is warned about and
recorded; the merge has already happened. Full main-push CI runs on that actual
commit. See the [delivery freshness decision](adr/active/validate-delivery-freshness-on-the-merge-result.md).

## Repository runner setup

- Mandatory CI in every target repository, with the `workflow` and
  `requiredChecks` configured for that project. The runner is chosen by the
  repository variable `CI_RUNS_ON` (a JSON array), defaulting to GitHub-hosted
  `ubuntu-latest`; see [manual CI](manual-ci.md).

Runner lane reservation and the exact administrator steps are documented in
[manual CI](manual-ci.md#reserved-delivery-runner-lane). The shared-pool setup
below remains the fallback until that configuration is applied.

Our installation uses a runner labelled `linux` and `i247-ci`. Before running
CI, the repository administrator configures it with:

```sh
gh variable set CI_RUNS_ON --repo maddevsio/i247 --body '["linux","i247-ci"]'
```

Required CI evidence uses
only the configured `requiredChecks` (`check` here); optional jobs may remain
queued, be skipped or be cancelled without blocking delivery.

## Native Actions presentation

The run title already identifies a batch in merge order, for example
`Batch PR #682 #678 #684 · merge abcdef1 · base deadbee · Checks · delivery`,
or a single `PR #17` with its merge/head/base revisions. These titles remain
unchanged. The job stays `check`; native Actions shows its current step and
elapsed time. Short step labels now describe the work: `plan` becomes
`Plan required checks`, `healthgate` becomes `Enforce code quality limits`, and
`tests` becomes `Run tests with full coverage`. Setup steps also have explicit
English names. Gate commands, order and conditional execution stay the same.

Previously a batch summary could say `main · abcdef1`. It now says
`Batch PR #682 #678 #684 · abcdef1`, using the existing `candidate_batch`
input. Single-PR summaries retain `PR #17 · abcdef1`; without PR inputs they
retain the ref. These are display labels; identity verification still decides
whether a result applies to the candidate.

Illustrative failed-run excerpt (timings are examples, not live measurements):

```text
❌ failure: Batch PR #682 #678 #684 · abcdef1
Failed stage: lint.
lint   | ❌ failed  | 1.2 s (1200 ms)
tests  | ❔ unknown | —
```

The real summary uses measured stage execution durations. An unrecorded stage
is unknown, with unavailable duration `—`; it is never called passed or assigned
an estimated time. Planned skips keep their reason and skipped outcome. A queued
run displays its existing candidate title and GitHub's native Queued state;
there is no executing step or generated summary yet. If the runner never reaches
summary generation, the summary remains unavailable. Native status and elapsed
time supply progress; no completion percentage or ETA is inferred.

Compatibility audit: `i247.yaml` requires `check` in both `requiredChecks` and
`ciSource.requiredJobs`. `src/ci/ci-run-verdict.ts` and
`src/ci/ci-run-observation.ts` select native jobs by that name.
`src/ci/ci-main-push.ts`, `src/ci/ci-retained-merge.ts` and
`src/delivery/github-delivery-merge-ci.ts` consume the existing candidate identity
step names and revision tuples. `src/ci/ci-priority.ts` recognizes run-title lane
suffixes and ordinary PR tuples. The workflow filename, titles, job name,
identity step names/position and step IDs remain unchanged. The existing
workflow contract tests cover these boundaries. The next already-required
candidate/main CI run verifies native presentation; no extra presentation run
is dispatched. Dispatch executes the workflow on main, so changed step labels
become visible after landing, while the checked-out candidate's summary code
can already render the batch identity during normal candidate verification.
