---
id: external-sensor-digests
title: External sensor digests and foreground scheduling
status: accepted
date: '2026-11-15'
tags:
- t3
- configuration
- language-neutral
decided_by: Approved issue scope; implementation PRs cited below
issues:
- https://github.com/maddevsio/i247/issues/441
- https://github.com/maddevsio/i247/issues/555
- https://github.com/maddevsio/i247/issues/566
supersedes: []
superseded_by: null
---

## Context

- T3 ticks provide agent wake-ups; user timers need periodic sensor observations.
- Evidence — [PR #469](https://github.com/maddevsio/i247/pull/469), [PR #520](https://github.com/maddevsio/i247/pull/520),
- Evidence — [PR #540](https://github.com/maddevsio/i247/pull/540), [PR #556](https://github.com/maddevsio/i247/pull/556),
- Evidence — [PR #557](https://github.com/maddevsio/i247/pull/557), [PR #565](https://github.com/maddevsio/i247/pull/565),
- Evidence — [PR #579](https://github.com/maddevsio/i247/pull/579).

## Decision

- Cadence — external timers call `schedule run`; `schedule loop` offers a foreground pass loop under OS supervision.
- Delivery — queue compact changed or threshold-crossing digests to existing T3 threads; do not launch agents.
- State — persist observations and send intent under one project lock; dry-run changes no state.
- Recovery — retry uncertain sends at the next due interval, allowing duplicates; never claim exactly-once delivery.
- Comparison — use stable sensor briefs, retaining current unknown observations in delivered text.

- T3 selection (069c) — Resolve actual role IDs at startup. Each role selects predefined sensor IDs in `roles.<roleId>.sensors`.
- Sensor definitions — The top-level `sensors` map defines sources and parameters. Validate references before start.
- Role readings — Pin lists for the run. Reuse the [collector](../../../src/runtime/management-sensors.ts) for structured results and per-source errors.
- Cadence — The [T3 management workflow](../../../workflows/management.ts) chooses when to read and which role receives each observation.
- External polling — Keep bounded command acquisition where the source requires it. The legacy scheduler above remains a separate route.

## Why

- Separating observations from agent ticks avoids spending model turns on routine polling.

## Consequences

- Record — T3 owns conversations and agent execution; i247 owns these sensor passes. Live delivery trials require separate observed evidence.
- Observer — The [host observer](../../../workflows/observe-host.ts) can record a fact and wake its addressed role.
- Deferred — Role list hot reload and a replacement for the legacy scheduled owner digest remain open. See [notifications](messenger-owner-notifications.md).
