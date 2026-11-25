---
id: prefer-t3-server-adapter
title: Prefer the T3 server adapter
status: accepted
date: 2026-11-25
tags: [t3, cli, language-neutral]
decided_by: product owner
issues: ["https://github.com/maddevsio/i247/issues/844", "https://github.com/maddevsio/i247/issues/590"]
supersedes: []
superseded_by: null
---

## Context

- The [CLI trial](allow-t3-cli-message-delivery.md) authorized scheduler messages to existing threads.
- T3 0.1.11 exposed authenticated Orchestrator V2 schedule snapshots and bounded thread projections.
- Live [QUEUE proof](https://github.com/maddevsio/i247/issues/844#issuecomment-7142111287) observed a busy recipient, command sequence and queued message.
- Live [STEER proof](https://github.com/maddevsio/i247/issues/844#issuecomment-7142142958) observed delivery during the same active turn.

## Decision

- Reads — Prefer V2 when the observation has equivalent semantics. Use the bounded HTTP thread projection for identity and lifecycle.
- Dispatch — Use ticketed WebSocket RPC `orchestration.dispatchCommand` with `message.dispatch` and default `queue_after_active` for scheduler digests.
- Pending slot — Use `queued-run.edit` against the observed queued run ID when the pending digest text changes.
- Receipt — Give each dispatch distinct command and message IDs. Accept a valid command sequence as acknowledgement of the dispatch.
- Discovery — Read the local T3 runtime file, require a loopback origin and verify the V2 environment descriptor.
- Authentication — Use native two-minute sessions with `orchestration:read` for reads and both `orchestration:read` and `orchestration:operate` for delivery.
- Credential lifecycle — Hold credentials in memory, obtain a single-use WebSocket ticket and request native revocation on exit.
- Urgency — An i247 schedule can request `steer_active` explicitly or restrict it to urgent sensor results. Both require an observed active `targetRunId`.
- Queue-only backend — Use the pending slot with an `URGENT:` prefix and an operator notice when steering is requested.

## Why

- The bounded projection supplies lifecycle facts and the full run list used to observe queues.
- Explicit modes and the commit sequence let the scheduler verify command admission through the scoped server.

## Consequences

- Startup — V2 checks bound standalone identity and lifecycle. Unreadable bindings still require manual reconciliation.
- Schedules and queues — Existing V2 schedule and queue endpoints continue to supply observation and reconciliation facts.
- Scheduler — Each schedule and recipient has one pending digest slot. An eligible steer can proceed while a routine digest waits.
- Human notifications — Keep the configured channel drivers.
- Coordinator activity — Turn rate and message load retain the CLI lifetime count and transcript sample. The bounded V2 timeline can truncate differently.
- Runtime metadata — Thread status, thread wait and background task observations retain their CLI reader. Queue depth comes from V2.
- Delegate placement — Retain the CLI read and actual launch receipt. Binding authority remains with the configured parent.
- Native prerequisite — Keep the startup executable probe and native scoped session issue and revoke.
- Configuration notices — Keep the existing CLI delivery path outside scheduler delivery.
- MCP — Use host tools for standalone launch, delegation and interactive agent communication.
- Unknown delivery — Persist uncertainty before writing the frame. Inspect the recipient queue and chat after a lost acknowledgement.
- Observation — An eligible later digest uses a fresh queue observation before any write.
- Authorization denial — A matching authorization failure proves the command was refused and allows a later due pass after permission recovery.
- Recovery — A later interval may send a newly triggered digest. Keep an unresolved one-shot pending. Skip automatic replay and CLI fallback.
- Cutover — SUP owns the one-time manual cutover and live busy-thread and reconnect checks in #844.
- language-neutral — Go: preserve the scoped transport and receipt behavior.
