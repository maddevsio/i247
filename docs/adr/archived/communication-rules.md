---
id: "communication-rules"
title: Role briefings own communication rules and configured channel languages
status: superseded
date: 2026-11-13
tags:
  - cli
  - language-neutral
decided_by: "Owner through issue #354"
issues:
  - https://github.com/maddevsio/i247/issues/354
supersedes: []
superseded_by: "queue-and-urgent-steer-preserve-role-communication-guidance"
---

## Context

- Live conventions were scattered across memories and tick prompts; roles need consistent startup guidance and configured languages.

## Decision

- Source — [Communication](../../principles.md#communication) links the canonical catalog of rule text and role applicability.
- Briefing — Every output format renders applicable rules; documents and tick prompts link to the briefing instead of copying text.
- Language — Project language governs artifacts; optional role language governs replies; optional agentLanguage overrides the agent channel.
- Defaults — Omitted role language inherits project language; omitted agentLanguage inherits the resolved role language.
- Transport — Cancellation remains a separate workaround pointer; T3 behavior is unchanged.

## Why

- One source prevents drift; explicit channel configuration supports the owner's language while keeping agent exchanges efficient.

## Consequences

- Tests — Cover each role, overrides and fallback; reject duplicated rule text in documents or prompt templates.
- Runtime — No source integrations, scheduler or transport changes are introduced.

- language-neutral — Go: preserve this decision and its observable contract in Go; replace language-specific internals as needed.
