---
id: adopt-sensor-parameters-at-pass-boundaries
title: Adopt sensor parameters at pass boundaries
status: accepted
date: '2026-11-18'
tags: [configuration, cli, t3, implementation-bound]
decided_by: Owner-approved issue scope
issues:
- https://github.com/maddevsio/i247/issues/786
supersedes: []
superseded_by: null
---

## Context

- Targeted reads and scheduled role messages need shared observation and action semantics.
- Briefing needs a separate budget for explicitly selected observations.

## Decision

- Observation — Use the existing sensor registry, acquisition, schemas and thresholds. Share each due acquisition across audiences.
- Missing data — Preserve the observed failure status and cause.
- Schedule and targeted-read budget — Use `sensors.<id>.timeoutMs`.
- Briefing selection and budget — Use `sensors.<id>.briefing.timeoutMs` and enforce it through the existing observation subprocess.
- Watch sources — Watch the parent directories of the selected YAML and configured file-backed overlay with `fs.watch`.
- Adoption — Validate both inputs at the next safe pass under the existing lease. Retain the last valid configuration on rejection.
- Receipts — Record the revision consumed by the pass. Confirm schedules against their effective inputs, actual identity, recipients and cadence.

## Why

- A common observation boundary supports different budgets with the same sensor semantics.
- Watching containing directories detects atomic file replacement while the current pass keeps its snapshot.

## Consequences

- Deferral — Name the configured schedule destination or give a targeted `i247 sense` command. Delivery requires its own observation.
- Rollout — Stop, reinstall and start on one installation with existing commands. Preserve core state, STOP, deduplication, recipients and active work.
- Live evidence — Observe natural delivery in the recipient threads after installation.
- implementation-bound — Go: preserve pass snapshots and receipt semantics when replacing the Node filesystem watch and subprocess APIs.
