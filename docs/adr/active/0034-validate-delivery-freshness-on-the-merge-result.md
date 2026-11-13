---
id: "0034"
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
- Delivery — reobserve current base and merge evidence immediately before the guarded merge effect.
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
- Race — base movement after observation remains subject to GitHub merge guards, not an atomic forge transaction.
- Scope — this is neither a batched merge queue nor a new scheduler.
