---
id: "defer-t3-cli"
title: "Defer T3 CLI integration"
status: "accepted"
date: "2026-11-12"
tags: ["t3", "cli"]
decided_by: "product owner"
issues: ["https://github.com/maddevsio/i247/issues/291"]
supersedes: []
superseded_by: null
---

## Context

- Probe — t3 thread start creates top-level threads with parentThreadId null (supervisor probe, 2026-11-12).
- Delegation — those threads are not delegates (supervisor probe, 2026-11-12).

## Decision

- T3 CLI integration — defer.
- Agent launch — retain MCP delegate_task (supervisor probe, 2026-11-12).

## Why

- Completion notifications — the coordinator would lose them with top-level threads (supervisor probe, 2026-11-12).
- Deferral — the owner chose "until better times" (owner, 2026-11-12).

## Consequences

- Integration — await a separate requirement with scope and rationale.
- Integration work — keep deferred.
