---
id: "0017"
title: "The factory complements T3 Code"
status: "accepted"
date: "2026-11-12"
tags: ["t3", "roles", "configuration"]
decided_by: "product owner"
issues: ["https://github.com/maddevsio/project-24-7/issues/291"]
supersedes: []
superseded_by: null
---

## Context

- T3 — provides infrastructure and the communication protocol.
- Agent launches — T3 provides a cheap way to launch agents.
- Source — owner decision in #291 and docs/principles.md.

## Decision

- Factory relationship — complement T3 Code.
- T3 replacement — do not build.
- Factory contribution — add tools and configurable work protocols.
- Conversations, execution and schedules — leave with T3.

## Why

- T3 already provides infrastructure, communication and cheap agent launches (#291).
- Work configuration — lives as validated project, role and profile config (docs/principles.md).

## Consequences

- Agent routing and work transitions — enforce through commands.
- Protocol boundaries — enforce formats, ownership and transitions.
- Harness scope — retain T3 ownership of conversations, execution and schedules.
