# Manual candidate CI

The [exact-candidate CI decision](adr/active/0024-exact-candidate-ci.md)
records trigger and evidence policy. Use the following observation workflow.

For this repository's default configuration:

```sh
i247 ci-status --project i247 --sha <full-head-sha> --pr <number> --ref <feature-branch>
```

Read the returned `next` action:

- `verified-green`: reuse this exact-SHA result.
- `wait`: an applicable run is pending; wait for its event without another dispatch.
- `needs-ci`: if authorized, execute the suggested command once for this candidate.
- `manual-retry`: inspect the failed/cancelled run before an explicit retry.
- `unavailable`: reconcile missing facts; unknown is not green or permission to dispatch.

Status commands only observe. Suggested commands include generated SHA/ref/title
inputs. CI validates checkout/run/expected SHA and supplied PR identity before
installation. A moved ref fails validation rather than verifying a different head.
Only the configured workflow's current-attempt required jobs count. A verified
green run is reusable; an older successful attempt within a rerun is not.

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

Project `ci` config defaults to `{ runners: 1, precedence: always, localCheck: full }`.
`runners` describes workflow capacity; it does not register or select runners.
`precedence: cancel-when-saturated` counts queued and in-progress workflow runs
and applies priority cancellation/refusal only at capacity. `never` disables
precedence. Only identified queued ordinary runs can be cancelled; running work
is never interrupted. i247 uses two dedicated ARM64 runners with saturation
precedence and quick local verification. Repository runner variables are managed
separately by administrators.

Project `delivery.freshness` defaults to `merge-result`. With a PR selector,
`ci-status` discovers the exact generated merge, head and base tuple. A dispatch
runs the branch workflow with `expected_merge` and `expected_base`, checks out
`refs/pull/N/merge`, and verifies identity before installation. The run title and
readiness evidence name all three revisions. Final conformance runs on that
candidate. A moved base needs only another CI run; the PR head and its task result,
review and acceptance stay unchanged. Conflicts still require an implementer.

Choose `delivery: { freshness: head-contains-base }` to retain head CI and the
requirement to merge the base into the branch. `--mode head` can inspect head CI
explicitly; it does not satisfy merge-result delivery policy.
