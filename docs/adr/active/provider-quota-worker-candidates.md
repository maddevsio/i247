---
id: provider-quota-worker-candidates
title: Base profiles and provider quota worker candidates
status: accepted
date: '2026-11-15'
tags:
- roles
- configuration
- capacity
- language-neutral
decided_by: Approved issue scope; implementation PRs cited below
issues:
- https://github.com/maddevsio/i247/issues/574
supersedes: []
superseded_by: null
---

## Context

- Fixed role profiles cannot choose an available alternative when provider quotas run low.
- Evidence — [PR #583](https://github.com/maddevsio/i247/pull/583).

## Decision

- Base — retain configured primary role profiles; ordered candidate profile IDs supply worker launch choices with their exact provider/model/optional effort/options settings, as normalized in [#762](https://github.com/maddevsio/i247/issues/762).
- Selection — require fresh complete quota across configured and all observed windows, including unknown durations.
- Remedies — use shared effective decisions; notify and authorized credits do not exclude a candidate.
- Cooldown — persist effective restrictive-provider exclusion until the latest binding reset; require fresh quota after reset.
- Unknown — skip unknown candidates; if none qualify, assignment still proceeds with a notice for coordinator launch selection.

## Why

- Observed provider capacity supports fallback without inventing model-specific availability.

## Consequences

- Record — Coordinator and supervisor remain on Claude; OpenCode implementer choices do not establish reviewer quality. T3 still performs launches.

- language-neutral — Go: preserve this decision and its observable contract in Go; replace language-specific internals as needed.
