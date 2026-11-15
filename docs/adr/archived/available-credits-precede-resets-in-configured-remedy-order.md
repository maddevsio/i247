---
id: available-credits-precede-resets-in-configured-remedy-order
title: Available credits precede resets in configured remedy order
status: superseded
date: 2026-11-13
tags:
  - capacity
  - language-neutral
decided_by: Product owner
issues:
  - https://github.com/maddevsio/i247/issues/389
supersedes: []
superseded_by: notify-by-default-and-restrict-only-with-certain-capacity-evidence
---

## Context

- #389 reports a reset planned despite available gifted Codex credits and credits first in `onThreshold`.
- The planner already ignored legacy `spendCredits` with an explicit order, but ordinary usage being disallowed vetoed the separate credit pool.

## Decision

- Order — apply `onThreshold` in order using fresh credit availability independently of ordinary subscription usage permission.
- Compatibility — keep legacy `spendCredits` behaviour only for providers without an explicit remedy list, as in ADR ordered-throttle-remedies.
- Reporting — report the selected remedy and skipped earlier remedies in capacity text and JSON.
- Execution — credit selection permits ordinary provider execution; planning itself never consumes a credit or reset.

## Why

- The owner requires gifted credits to be used before banked resets.
- Subscription quota exhaustion does not establish that a separately observed credit pool is unusable.

## Consequences

- Credits — available credits with `[credits, reset, narrow]` prevent a new reset plan even when ordinary usage is disallowed.
- Unknowns — missing, empty or stale credit evidence still falls through to the next remedy.
- Recovery — existing explicit reset retry and accounting rules remain governed by ADR ordered-throttle-remedies.

- language-neutral — Go: preserve this decision and its observable contract in Go; replace language-specific internals as needed.
