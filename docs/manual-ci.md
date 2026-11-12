# Manual candidate CI

Feature pushes and PRs do not start CI. Main pushes do; candidates use
`workflow_dispatch` after local `make check`; CI runs the same `make check` on the exact SHA.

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

When onboarding a target repository, use the same runner selection in its workflow:

```yaml
jobs:
  check:
    runs-on: ${{ fromJSON(vars.CI_RUNS_ON || '["ubuntu-latest"]') }}
```

`CI_RUNS_ON` is a repository variable containing a JSON array of runner labels.
When unset, it selects GitHub-hosted `ubuntu-latest`. Set it to the labels of an
available self-hosted runner to use that installation. Configure the workflow file
and required job names in the factory project's `workflow` and `requiredChecks`.
See the [README installation note](../README.md) for this repository's labels.

Every target-project CI job should declare `timeout-minutes`; bound setup and
installation steps too. This repository uses a 20-minute job limit and 5-minute
limits for checkout, setup-node, cache restore/save and dependency installation.
Copy these limits during target onboarding. Native run/job timeouts appear in
`ci-status` as failure reason `timed_out`, with the existing exact-run retry command.
Inspect the timeout before explicitly retrying; observation never starts a run.

The non-blocking `macos-smoke` job also checks the exact run SHA with `make setup`
and a source-entry `briefing` smoke. It defaults to GitHub-hosted `macos-latest`;
`CI_MACOS_RUNS_ON` accepts the same JSON-array format as `CI_RUNS_ON` to select
other macOS runner labels. Its result is recorded separately from required `check`.
