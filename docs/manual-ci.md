# Manual candidate CI

Feature pushes and PRs do not start CI. Main pushes do; candidates use
`workflow_dispatch` after local `make check-fast`; CI runs the full `make check`.

```sh
make ci-status PROJECT=sample SHA=<full-head-sha> PR=<number> REF=<feature-branch>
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

## Shared-runner timeout budgets

Every target-project CI job must declare `timeout-minutes`; bound network setup
steps too. This repository uses a 20-minute job budget and 5-minute limits for
checkout, setup-node, cache restore/save and locked dependency installation.
These values live in the workflow with comments. During onboarding, copy these
limits into the target workflow and set its `githubReadiness.ciSource.timeoutMinutes`
to the job budget (integer 1–360; observation defaults to 20 minutes).
For workflows with different job budgets, use the largest budget for observation.

`ci-status` reports native run/job timeouts as `timed_out`, with an exact-SHA
workflow re-dispatch command when REF is supplied. A still-running job whose
non-null `started_at` exceeds the configured budget reports `stuck?`, with cancel
and re-dispatch commands. Queued time does not consume this budget; unknown start
times stay unknown. WAIT returns this overdue observation for operator action.
Inspect the run, explicitly cancel if needed, confirm termination, then dispatch
only if authorized. Observation never cancels or dispatches. A missing REF leaves
the re-dispatch command unavailable; supply the current candidate branch.

To verify runner enforcement, coordinate a short queue window, use a throwaway
branch with a `sleep 120` step and `timeout-minutes: 1` inside a bounded job,
and record the run URL and native timeout outcome. Keep the hanging step out of
the candidate workflow and run the normal exact-head gate afterward.
