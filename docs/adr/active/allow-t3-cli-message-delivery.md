---
id: allow-t3-cli-message-delivery
title: Allow T3 CLI message delivery
status: accepted
date: 2026-11-14
tags:
  - t3
  - cli
  - language-neutral
decided_by: product owner
issues:
  - https://github.com/maddevsio/i247/issues/434
supersedes:
  - defer-t3-cli
superseded_by: null
---

## Context

- Issue #434 records owner approval for external schedulers to deliver messages to T3 threads.
- The previous deferral covered all T3 CLI integration because top-level CLI threads lacked delegate completion notifications.
- Follow the [context](../../principles.md#context-engineering) and [prototype](../../principles.md#prototype-first-then-tune) principles.

## Decision

- Message delivery — allow external schedulers to send messages to existing T3 threads through the T3 CLI; supersede deferral only in this scope.
- Agent launch — retain MCP `delegate_task` for agent launch; this decision does not authorize CLI agent launch.
- Responsibilities — i247 delivers messages and work protocols; T3 owns conversations, execution and schedules ([decision](complement-t3-code.md)).
- Trial — start with one scheduler and observe its delivery before expanding.

## Why

- Message delivery serves the planned external scheduler without replacing delegate launches or their completion notifications.
- A small observed trial tests the integration on real work before further design.

## Consequences

- Scheduler transport — The [T3 server adapter decision](prefer-t3-server-adapter.md) updates delivery. The original launch boundary still applies.
- Implementation — this records permission and scope; scheduler and message-delivery implementation require separate tasks.
- Launch scope — the earlier launch deferral remains in force; no scheduler, agent loop or UI is added here.
- Shipped digests — [PR #469](https://github.com/maddevsio/i247/pull/469) implements external sensor delivery.
- Foreground loop — [PR #557](https://github.com/maddevsio/i247/pull/557) adds periodic sensor passes.
- Retained deferral — CLI agent launch stays deferred; see [sensor digests](external-sensor-digests.md).

- language-neutral — Go: preserve this decision and its observable contract in Go; replace language-specific internals as needed.
