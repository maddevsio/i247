---
id: sinking-task-triage
title: Sinking task thresholds and explicit triage
status: accepted
date: '2026-11-15'
tags:
- roles
- configuration
- language-neutral
decided_by: Approved issue scope; implementation PRs cited below
issues:
- https://github.com/maddevsio/i247/issues/594
supersedes: []
superseded_by: null
---

## Context

- Long-running tasks and repeated returns need visible triage rather than automatic scope changes.
- Earlier triage implementation — [PR #397](https://github.com/maddevsio/i247/pull/397).
- Evidence — [PR #603](https://github.com/maddevsio/i247/pull/603).

## Decision

- Signal — derive age and own/external returns from retained metadata; configure thresholds as operational values.
- i247 — tune to two hours, two own returns and two external returns.
- Triage — record keep, reprioritize, restart or split with reason and counters; reset the observation window.

## Why

- Operational tuning makes observed friction actionable without rewriting tracked structure.

## Consequences

- Record — Counters are bounded-history approximations; triage does not itself change ownership, priority or scope. Existing task-triage behavior is
- Detail — retained by PR #603.

- language-neutral — Go: preserve this decision and its observable contract in Go; replace language-specific internals as needed.
