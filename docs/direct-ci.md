# Direct CI observation

Use `make ci-status PROJECT=sample SHA=<full-head-sha> PR=<number> REF=<branch>`.
It reads GitHub workflow runs and current-attempt jobs without starting CI.
Missing or unverifiable facts stay unknown. Follow [manual CI](manual-ci.md)
for the returned action and [CI results](ci-brief.md) for diagnostics.
