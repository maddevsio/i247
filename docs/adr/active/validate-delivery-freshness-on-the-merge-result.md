---
id: "validate-delivery-freshness-on-the-merge-result"
title: Validate delivery freshness on the merge result
status: accepted
date: 2026-11-13
tags:
  - github
  - ci
  - verification
decided_by: Product owner
issues:
  - https://github.com/maddevsio/i247/issues/378
supersedes: []
superseded_by: null
---

## Context

- Requiring every PR to contain main repeats specialist work despite unchanged task commits.
- Head CI alone cannot prove that independently green changes compose safely (#376).

## Decision

- Default — project `delivery.freshness` selects `merge-result`.
- Identity — evidence binds `refs/pull/N/merge` to its exact SHA and ordered base/head parents.
- Dispatch — target the head branch, since GitHub dispatch requires a branch or tag.
- Checkout — fetch the merge ref and refuse identity drift before installation.
- Evidence — the run title binds merge, head and base; all gates and final conformance run on the merge result.
- Decisions — task result, review and acceptance stay bound to the unchanged PR head.
- Base movement — request only new merge-result CI; never change the head automatically.
- Delivery — reobserve current base and merge evidence, then persist that tuple before requesting the merge.
- Head guard — `gh pr merge --match-head-commit` compares the PR head only; it does not compare the base SHA.
- Detection — after merge, compare the squash commit's first parent with the saved observed base.
- Record — persist pending, matched, mismatch or unknown verification in canonical issue metadata.
- Warning — mismatch or unavailable proof is printed loudly and returned in JSON; it cannot undo the completed merge.
- Recovery — a merged PR resumes cleanup and issue closure without requesting a new merge-result CI run.
- Conflicts — the implementer resolves textual conflicts and publishes new head evidence.
- Alternative — choose `head-contains-base` when CI cannot validate merges or policy requires base ancestry.
- Compatibility — the alternative retains the existing behind-base refusal and queue preparation.

## Why

- Composition is validated without changing the reviewed task revision.
- Independent decisions remain meaningful without repeated specialist work caused solely by base movement.

## Consequences

- Persistence — dispatch intents bind merge/base revisions and persist before external requests.
- Recovery — uncertain execution requires explicit recovery; no exactly-once claim is made.
- Safety — CI identity, readiness, effect ordering and readbacks remain required.
- Accepted race — main can advance between the last observation and GitHub's merge; no base-SHA CAS is claimed.
- Window — normally seconds; network latency and admission cooldowns can lengthen it.
- Operations — the coordinator schedules factory deliveries sequentially; external main writers remain possible.
- Locks — the per-issue writer lock guards metadata, and the shared mutation lock serializes individual GitHub writes.
- Limits — those locks do not make observation-to-merge atomic or exclude writers on other hosts.
- Main CI — the checked-in push-to-main workflow runs the full plan and conformance on the actual squash commit.
- Follow-up — a parent mismatch records the untested-base outcome and tells the operator to inspect that main-push CI.
- Truth — post-merge detection does not retroactively turn the merge into a tested or prevented operation.
- Scope — this is neither a batched merge queue nor a new scheduler.
