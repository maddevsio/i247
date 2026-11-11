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
