# Direct CI observation

Use `make ci-status PROJECT=project-24-7 SHA=<full-head-sha> PR=<number> REF=<branch>`.
It reads GitHub workflow runs and current-attempt jobs without starting CI.
Missing or unverifiable facts stay unknown. Follow [manual CI](manual-ci.md)
for the returned action and [CI results](ci-brief.md) for diagnostics.

Dispatch CI only on a ready candidate after local validation. A newer dispatch
for the same candidate branch cancels the older queued or running check; different
branches have separate concurrency groups. Main runs each have a unique group keyed by run ID, so neither pending nor
running main checks are cancelled by concurrency.
Always observe the exact current SHA: a superseded SHA cancellation is not a
failure of the current candidate. Reuse existing green or wait for an existing
queued/running run instead of dispatching a duplicate.
