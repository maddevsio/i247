---
id: "read-only-capacity"
title: Capacity observations stay read-only
status: superseded
date: 2026-11-12
tags:
  - capacity
  - language-neutral
decided_by: product owner
issues:
  - https://github.com/maddevsio/i247/issues/290
supersedes: []
superseded_by: "ordered-throttle-remedies"
---

## Context

- Quota windows alone do not show the owner's available banked resets or credit balances.
- #290 records read-only Codex and Claude evidence and identifies provider data to inspect.

## Decision

- Banked resets — display exposed counts and expiries.
- Credits — display exposed balances.
- Reset consumption — never trigger it.
- Missing observations — document as unavailable.

## Why

- Capacity output omitted banked resets and credit balances (#290).
- Display only — the owner looks at it often; using a reset is the owner's decision (owner, 2026-11-12).

## Consequences

- Provider probes — keep read-only.
- Claude consume endpoint — do not call.
- Unknown data — preserve as unknown.

- language-neutral — Go: preserve this decision and its observable contract in Go; replace language-specific internals as needed.
