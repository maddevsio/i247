---
id: "operating-policy-and-protocol"
title: "Operating policy versus protocol constants"
status: "accepted"
date: "2026-11-13"
tags: ["configuration", language-neutral]
decided_by: "product owner"
issues: ["https://github.com/maddevsio/i247/issues/174", "https://github.com/maddevsio/i247/issues/294"]
supersedes: []
superseded_by: null
---

## Context

- Issue #174 inventories operating-policy literals that installations could not tune without code changes.
- The first implemented slice covers CI wait, capacity timings, task labels, NOTES and task input limits.

## Decision

- Operating policy — expose configuration with defaults and per-project overrides.
- Protocol and platform limits — retain named constants rather than configurable escape hatches.
- Repository default branch — observe the GitHub repository fact instead of assuming main.
- Existing configured policy — retain its existing owners; do not add duplicate controls.

## Why

- Installations and projects need to tune operating policy without code changes (#174).
- GitHub body boundaries and managed metadata formats are external or stored contracts.
- GitHub identity — keep authorization independent of resource ownership and retained evidence; use an explicitly selected App or the configured gh writer.
- Hashes, private permissions, expected-head leases and persist-before-side-effect rules protect integrity and ownership.
- Provider endpoints, credential formats, windows and normalization ranges follow external wire semantics.
- Node timer/numeric ranges, unit conversions, dates and colors are representation constraints.
- Task grammar and exact-revision publication semantics are validated protocols.
- Quality gates and unknown/advisory semantics are product invariants, not tunable thresholds.

## Consequences

- Amendment — [Policies as code](policies-as-code.md) adds versioned behavioral units, delivery and rendering.
- Amendment — [Consumer facts](consumer-facts-from-selected-configuration.md) separates selected-project facts from product identity.
- Integrity — Protocol constants and mandatory checks retain the boundaries in this decision.


- Implemented configuration — render schema metadata on demand; see [use-on-demand-configuration-references](use-on-demand-configuration-references.md).
- Deferred policy — retain separately scoped follow-ups under #174; this migration implements no new controls.
- Retention — deferred collection counts and evidence/history caps remain a later slice coordinated with #158.
- Transport — defer observation/page/process bounds, output buffers, read retry counts and backoff.
- Capacity — defer provider I/O, credential/response budgets and collection-shape limits.
- Presentation — defer output/diagnostic/summary bounds.
- Execution — defer runtime/check timeouts and process buffers.
- Coordination — defer cadence/stale-receipt policy; T3 still owns schedules.
- Validation — defer configurable text/title bounds; platform constraints still apply.

- language-neutral — Go: preserve this decision and its observable contract in Go; replace language-specific internals as needed.
