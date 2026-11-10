# Filled PR example v1 (illustrative, not production evidence)

PR #16 delivers read-only PR outcome rendering and a guarded managed publisher
for parent [#8](https://github.com/maddevsio/project-24-7/issues/8), slice
[#11](https://github.com/maddevsio/project-24-7/issues/11). A previously handwritten
body could hide missing review; the same configured rows now persist on refresh.

## Validation and limitations

Worker: github-pilot-worker, existing cycle-1 assignment. The candidate SHA and
real CI links come from the actual command, never this example. Lifecycle/cycle
validation and independent acceptance remain pending. The next owner is the
independent reviewer after worker checks; coordinator routes the handoff.

<!-- project-24-7:readiness:start -->
## Readiness

**Unknown — lifecycle/cycle and independent acceptance not verified.**

| Criterion | Status | Evidence owner / revision / cycle / references | Next action |
| --- | --- | --- | --- |
| P8-OUTPUT — Readable rows and prose preservation | ❔ unknown — independent decision required | Independent acceptor; SHA missing; cycle unknown; missing | Inspect actual issue and PR |
| P8-CHECK — Candidate quality and native CI | ⏳ pending — CI running | GitHub Actions; SHA from live command; cycle unknown; run link pending | Wait for actual CI completion event |
| P8-REVIEW — Independent review | ❔ unknown — independent review missing | Independent reviewer; SHA from live command; cycle unknown; missing | Coordinator dispatches reviewer |
| P8-LIVE — Live pilot and product acceptance | ❔ unknown — independent decision required | Independent observer/acceptor; cycle unknown; missing | Complete #12–15, record actual pass/fail |
<!-- project-24-7:readiness:end -->

Human explanation after the managed section is preserved. No expanded legend.
