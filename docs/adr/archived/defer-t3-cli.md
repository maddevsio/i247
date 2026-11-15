---
id: defer-t3-cli
title: Defer T3 CLI integration
status: superseded
date: 2026-11-12
tags:
  - t3
  - cli
  - language-neutral
decided_by: product owner
issues:
  - https://github.com/maddevsio/i247/issues/291
supersedes: []
superseded_by: allow-t3-cli-message-delivery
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

- Supersession scope — message delivery only; the replacement retains MCP agent launch and defers CLI launch.

- Integration — await a separate requirement with scope and rationale.
- Integration work — keep deferred.
- Historical scope — [PR #443](https://github.com/maddevsio/i247/pull/443) supersedes message-delivery deferral;
- Detail — [PR #469](https://github.com/maddevsio/i247/pull/469) ships sensor delivery. Only CLI agent launch remains deferred.

- language-neutral — Go: preserve this decision and its observable contract in Go; replace language-specific internals as needed.
