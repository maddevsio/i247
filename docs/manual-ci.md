# Manual candidate CI

Issue33 moves feature CI to explicit `workflow_dispatch`; the integrated branch
keeps `push.branches: [main]`. The workflow remains enabled. The migration does
not cancel running jobs or block authorized fixes to red main. Previously
cancelled runs are historical cancellations, not source failures or green.

After the final local `make check`, observe once:

```sh
make ci-status SHA=<full-current-sha> REF=<current-feature-ref>
```

The JSON `next` contains exact SHA, ref, ref URL, run URL and a separate command
when manual action is indicated. It does not execute that command.

- `verified-green`: a configured workflow's current-attempt required jobs passed
  at this SHA. Reuse it; do not rerun for a stage change or repeated check.
- `wait`: this SHA already has an applicable pending run. Wait on its linked
  event; do not dispatch another.
- `needs-ci`: no applicable run, or explicitly inspected evidence has stale
  identity. Use the suggested new current-ref/SHA dispatch after the local gate.
- `manual-retry`: inspect the linked current-SHA failed/cancelled attempt, then
  explicitly retry if authorized. Never rerun an old SHA to prove a new one.
- `unavailable`: facts could not be verified. Reconcile the observation, without
  treating unknown as missing/green or submitting a duplicate.

An agent authorized for the task can execute the separate manual command without
asking the human again. For example:

```sh
make ci-status SHA=<full-current-sha> REF=<current-feature-ref>
# Execute the returned next.command only when authorized; it includes generated title inputs.
```

The workflow checks out `github.sha`, then checks checkout SHA equals run SHA
and, for dispatch, the required full lowercase expected SHA and generated title
SHA/ref. `pr-check` supplies the actual PR number; CI validates its open PR head
and repository through GitHub before installation. `ci-status` without a PR
uses the honest branch fallback. If the ref advanced
between request and execution, the job fails rather than claiming the old
candidate passed. Node22/WASI, lockfile installation, the complete quality gate
and bounded logs remain intact. No CI framework, runner/global settings or
credentials are added. `node_modules` is not a verification substitute.

Discovery reads at most100 exact-SHA runs for the configured workflow, accepts
native push/dispatch events, and verifies each selected run's current attempt
and job identities. A verified green is preferred to a separate cancelled or
pending run at the same SHA. An old successful attempt within a rerun does not
count: only that run's current attempt is inspected. If there is no verified
green, a pending run takes precedence over a failed/cancelled run for guidance.
Incomplete or malformed observations fail closed. Read-only PR status uses the
same configured workflow observation as delivery and publication; a matching
check name from another workflow cannot establish success. PR publication
reobserves workflow evidence during preflight and compares stable run/attempt
identity as well as rendered facts, excluding only observation time. Any change
aborts before writing. Delivery reobserves again
after publication, so a new pending, failed or cancelled attempt blocks readiness
even when the named check rollup has not changed. Each observation is bounded;
this does not make GitHub reads or publication atomic.

The observer makes GETs only,
with bounded subprocess time/output, and never dispatches, reruns, polls or
claims an atomic observation/exactly-once external execution.

The integrated npm cache optimization retains this manual trigger contract.
It skips cloud restoration only for an untrusted local successful-install hint;
locked npm ci and the complete gate remain mandatory. The one-off branch smoke
workflow source is retired; historical runs remain evidence for their original
SHAs. See [cache behavior and limits](npm-cache.md).
