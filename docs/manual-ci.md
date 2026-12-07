# Manual candidate CI

The [exact-candidate CI decision](adr/active/exact-candidate-ci.md)
records trigger and evidence policy. Use the following observation workflow.

For this repository's default configuration:

```sh
i247 ci-status --pr <number>
```

With `--pr`, status uses the current PR head for omitted `--sha` and `--ref`.
Supply both explicitly to observe a specific candidate. Use `ci-status --wait`
to wait for a pending run. The i247 policy polls every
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

A successful ordinary `ci-dispatch` reports that the request was sent even
while the run is still being discovered. Use the returned status command to
observe it. Progress on stderr reports time and GitHub calls for observation,
precedence, admission and the workflow request.

Project `ci` schema defaults are [generated from code](configuration.md#generated-schema-defaults).
`runners` describes workflow capacity; it does not register or select runners.
`precedence: cancel-when-saturated` counts queued and in-progress workflow runs
and applies priority cancellation/refusal only at capacity. `never` disables
precedence. Only identified queued ordinary runs can be cancelled; running work
is never interrupted. It cannot reserve a runner already occupied by ordinary work.

## Reuse the candidate identity check

The factory workflow calls the [same verifier](../src/ci/ci-identity.ts) through
`make ci-check PHASE=identity` and records its result in the factory check report.
A target workflow can invoke the verifier directly with Node.js 22.13+ before
installing its own dependencies. Place a trusted i247 checkout at a reviewed,
pinned full revision outside the target checkout, for example at
`$RUNNER_TEMP/i247`. Run this step from the target checkout with `gh`, Git and
Node.js available:

```sh
node --experimental-strip-types --input-type=module -e '
  import { pathToFileURL } from "node:url";
  const { verifyCandidate } = await import(pathToFileURL(process.argv[1]).href);
  verifyCandidate(process.env, process.argv[2]);
' "$RUNNER_TEMP/i247/src/ci/ci-identity.ts" "$(git rev-parse HEAD)"
```

Use the [factory workflow's job environment and identity step name](../.github/workflows/check.yml)
to map inputs and pass a read token with access to the PR. For merge-result
mode, fetch and check out `expected_merge` with its parents. The verifier
checks the full SHAs, the PR head and ref, the ordered merge parents and the
recomputed tree. The delivery lane also checks the current target branch tip.
Use the full-identity step name beginning with `Verify candidate identity · `
on the required job and let a verifier failure fail the job. Setup steps may
precede it. Run the target's configured quality gate after identity succeeds.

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

The required `check` job always runs. For an exact merge-result dispatch, the
planner reads the complete Git diff from the tested merge's verified base to the
tested merge. A successful main-push run for that exact base is required before
selecting a subset of checks.

- Configuration-only changes to root `i247.yaml` and `i247.bootstrap.yaml` run
  offline validation through the production configuration loader. Both files
  must remain regular, non-executable files.
- Documentation-only changes run organisation, decision validation and local
  Markdown link checks. `.ci-plan.json` defines the eligible Markdown paths.
- Mixed configuration and documentation, code, CI, tooling, schema, config
  additions or removals, and paths outside the allowlists run the full suite.
  Unavailable, incomplete or ambiguous observations also select the full suite.

The plan records the PR, head, tested merge, base and required phases in
the run-attempt report. The summary verifies these against the same exact
candidate and fails the job if required results are absent or inconsistent. The
delivery reader requires successful plan, repository-check, and summary steps.
The repository-check step runs configuration validation for a config-only plan.
A moved base requires fresh CI. Current-head independent review is still required
for delivery.

Main pushes run the full suite unless they can reuse a delivered tree with full
candidate verification. Selective candidate runs do not supply that full-suite
proof. Explicit head-only dispatches and `make quick` retain their existing
documentation selection relative to `origin/main`. Local quick checks include
uncommitted and untracked changes and use related tests for code changes, while
full hosted checks retain all coverage and quality gates.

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

## Main-push evidence lookup

The check workflow searches successful workflow dispatches in pages of 10 and
stops after eight subprocess calls, including the local tree read. Set these
GitHub Actions configuration variables at repository or organization level to
tune the lookup:

| Variable | Default | Accepted integer milliseconds |
| --- | ---: | ---: |
| `CI_MAIN_PUSH_CALL_TIMEOUT_MS` | 3000 | 1–30000 |
| `CI_MAIN_PUSH_SEARCH_TIMEOUT_MS` | 10000 | 1–45000 |

A blank variable uses its default. Each call is capped by the remaining search
time. Invalid values run the full checks and log a configuration diagnostic.
The lookup logs subprocess timings, the total elapsed time and the fallback
reason when it cannot verify reuse.
