---
id: contain-interrupted-thread-sends-at-the-briefing-boundary
title: Contain interrupted thread sends at the briefing boundary
status: accepted
date: 2026-11-13
tags:
  - t3
  - roles
  - language-neutral
decided_by: "Issue #355 approved scope"
issues:
  - https://github.com/maddevsio/i247/issues/355
supersedes: []
superseded_by: null
---

## Context

- Queued coordinator sends return synthetic owner STOP diagnostics outside factory CLI execution.
- Evidence — two byte-identical retries succeed; the host activity view does not expose the cancellation actor.
- Cause — inconclusive beyond the T3/Claude tool boundary; incoming messages overlap but do not prove causation.
- Timeline — see the [report](../../incidents/355-thread-send-cancellation.md) for timestamps, tool IDs and reproduction.

## Decision

- Request identity — require a stable clientRequestId on initial sends; never retry a failed send without an ID, reporting delivery unknown.
- Recovery — install the approved briefing hook for all roles: one silent retry, preserving all arguments and clientRequestId.
- Escalation — report only a second failure with both tool item IDs and delivery unknown; do not retry again.
- Owner authority — an explicit owner stop/pause takes precedence over recovery.
- Distribution — use the shared communication field for JSON, text and inline decision briefings.

## Why

- Two historical exact-input recovery pairs support one bounded retry without claiming exactly-once execution.
- Changing tick cadence or message routing has no causal evidence.
- A CLI transport wrapper would require a new T3 integration outside the factory's current execution boundary.
- The draft gives a minimal host reproduction recipe without claiming a deterministic reproduction or proven upstream defect.

## Consequences

- Execution — briefing-only guidance; no factory transport/retry/report code path exists to test with injected cancellations.
- T3 report — prepared but unfiled; maintainers need internal cancellation and approval traces to establish root cause.
- Live acceptance — AC-02 requires one hour of coordinator activity after delivery; no such result is claimed here.
- Independent evidence — review and product acceptance remain separate from this implementation report.

- language-neutral — Go: preserve this decision and its observable contract in Go; replace language-specific internals as needed.
