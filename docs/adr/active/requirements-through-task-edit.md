---
id: "requirements-through-task-edit"
title: "Change requirements only through task-edit"
status: "accepted"
date: "2026-11-12"
tags: ["roles", "github", language-neutral]
decided_by: "product owner"
issues: ["https://github.com/maddevsio/i247/issues/130", "https://github.com/maddevsio/i247/issues/291"]
supersedes: []
superseded_by: null
---

## Context

- Comments on #130 added AC-04/AC-05 beyond the requirements snapshot.
- Root later accepted AC-01..AC-03 and moved the extras outside that scope.

## Decision

- Requirements changes — use task-edit only.
- Comments — do not extend assigned scope.

## Why

- #130 required explicit reconciliation of comment additions with the accepted scope.

## Consequences

- Changed snapshot — reread and reconcile through supported commands.
- Comment extras — report to coordinator.

- language-neutral — Go: preserve this decision and its observable contract in Go; replace language-specific internals as needed.
