---
id: "complement-t3-code"
title: "The factory complements T3 Code"
status: "accepted"
date: "2026-11-12"
tags: ["t3", language-neutral]
decided_by: "product owner"
issues: ["https://github.com/maddevsio/i247/issues/291"]
supersedes: []
superseded_by: null
---

## Context

- T3 — provides infrastructure and the communication protocol.
- Agent launches — T3 provides a cheap way to launch agents.
- Sources — owner, 2026-11-12; docs/principles.md.
- Principles — "T3 owns conversations, execution and schedules; the harness does not replace it".

## Decision

- T3 — provides infrastructure, the communication protocol and cheap agent launch.
- Factory — adds tools and configurable work protocols.
- Conversations, execution, schedules — owned by T3.

## Why

- T3 already provides infrastructure, communication and cheap agent launches (#291).
- Work configuration — lives as validated project, role and profile config (docs/principles.md).

## Consequences

- Agent routing and work transitions — enforce through commands.
- Protocol boundaries — enforce formats, ownership and transitions.
- Harness scope — retain T3 ownership of conversations, execution and schedules.
- External schedules — [PR #469](https://github.com/maddevsio/i247/pull/469) adds sensor passes and digest delivery.
- T3 scope — retains agent ticks, conversations and execution; see [sensor digests](external-sensor-digests.md).

- language-neutral — Go: preserve this decision and its observable contract in Go; replace language-specific internals as needed.
