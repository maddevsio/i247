---
id: "validate-delivery-freshness-on-the-merge-result"
title: Validate delivery freshness on the merge result
status: accepted
date: 2026-11-13
tags:
  - github
  - ci
  - verification
  - language-neutral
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
- Identity — evidence binds a native or factory merge result to its exact SHA and ordered base/head parents.
- Target — resolve delivery.targetBranch for PR creation, candidate CI and delivery. A PR with another base is ineligible.
- Default — omission and `:default` use the current GitHub default branch.
- Dispatch — target the resolved base branch workflow, with separate head/base/merge inputs.
- Checkout — fetch the exact merge SHA and refuse identity drift before installation.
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
- Follow-up — a parent mismatch records the untested-base outcome and tells the operator to inspect push CI for the delivery branch.
- Truth — post-merge detection does not retroactively turn the merge into a tested or prevented operation.
- Scope — this is neither a batched merge queue nor a new scheduler.

- Stale native ref (#405) — the approved no-op base PATCH on #397 refreshed PR metadata, but merge parents stayed stale after ten minutes.
- Probe evidence — https://github.com/maddevsio/i247/issues/405#issuecomment-6865057613.
- Factory preparation — explicit dispatch uses merge-tree and commit-tree with ordered parents [current base, unchanged task head].
- Factory ref — refs/i247/merge-result/pr-N/<base12>/<head12>; validate full parents and tree despite shortened names.
- Push recovery — persist the plan before a leased immutable push; observe uncertain outcomes before explicit retry.
- Workflow isolation — custom ref pushes trigger no workflow; dispatch CI explicitly from the current base branch workflow.
- Checkout proof — verify exact merge SHA, live base, ordered full parents and recomputed tree before installation.
- Evidence binding — inputs/title bind head, base and merge separately; preserve run/job attempt membership verification.
- Native recomputation — prefer an existing factory tuple when GitHub later regenerates a different valid native merge.
- Post-merge tree — compare delivered main tree with the tested tree; warn loudly for the #148 safety owner, with no automatic revert.
- Artifact cleanup — delivery removes its artifact; dispatch/delivery retire closed PRs and old pairs with exact observed leases.
- Writer authority — all writes use the release-verified gate; real conflicts return to the implementer to merge base and resolve them.
- Forge portability — adapters own transport/ref observations; Git preparation and freshness rules remain forge-neutral.

- language-neutral — Go: preserve this decision and its observable contract in Go; replace language-specific internals as needed.
