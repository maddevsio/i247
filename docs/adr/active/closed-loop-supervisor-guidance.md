---
id: closed-loop-supervisor-guidance
title: Closed-loop supervisor guidance
status: accepted
date: '2026-11-16'
tags:
- roles
- configuration
- language-neutral
decided_by: Owner through issue #722
issues:
- https://github.com/maddevsio/i247/issues/722
supersedes: []
superseded_by: null
---

## Context

- Existing supervisor guidance required a full board re-read every tick and embedded finding #147.
- It did not verify whether an instruction was sent, consumed or effective.
- The owner asked for concise persisted behavior separating an immediate correction from a warranted systemic change (#722).
- Canonical findings are discoverable through the configured board and finding inventory.
- At decision time the i247 board discovers canonical findings #142–#148 and #445.
- The supervisor owns current occurrence updates, including #147 in i247, rather than a code constant.
- Historical finding rows, including #147, carry older lifecycle prose.
- That prose closes a row once the fix is live without the current 24-hour quiet period.
- The documented rule requires 24 hours since runtime verification and the last occurrence.
- The rule lives in [write commands](../../task-verbs.md) and the finding closure guard.

## Decision

- One source — update `src/config/supervisor-guidance.ts` and the default rendered briefing.
- Checklist — fresh briefing/handover/coordinator facts; useful external-project outcome; targeted age/returns.
- Checklist — one correction; verify sent, consumed and effective; maintain findings by evidence and recurrence.
- Reporting — WHAT IS HAPPENING and WHAT TO DO, with systemic action only if warranted.
- Board reuse — reuse a fresh board and target only uncertain facts; a full-board pass is not mandatory every tick.
- Investigation — age or return counts trigger a targeted check even while the owner is busy.
- Findings — discover rows through the configured board and inventory, never an embedded row number.
- Ownership — the supervisor owns current occurrence updates for the observed rows.
- Legacy prose — the documented 24-hour closure rule is authoritative; preserve historical row text.
- Closure — do not change closure code or close rows to reconcile prose.
- Bounds — no parallel catalog, framework or runtime gate; no model, capacity, CI or authority change.
- Bench — no restart or four-role cold-start bench for this wording-only change.

## Why

- One role source avoids copied owner rules and keeps the rendered briefing current.
- Reusing fresh evidence avoids repeated full-board polling and focuses attention.
- Separating sent, consumed and effective outcomes prevents activity from posing as a result.

## Consequences

- Tests — exercise rendered guidance, closed-loop, immediate-versus-systemic and board reuse.
- Tests — cover findings discovery and the lifecycle discrepancy.
- Findings — existing rows and their history remain unchanged.
- Delivery — implementation follows through a reviewed feature PR.

- language-neutral — Go: preserve this decision and its observable contract in Go; replace language-specific internals as needed.
