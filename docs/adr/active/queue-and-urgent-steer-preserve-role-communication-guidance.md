---
id: "queue-and-urgent-steer-preserve-role-communication-guidance"
title: Queue and urgent steer preserve role communication guidance
status: accepted
date: 2026-11-13
tags:
  - cli
  - roles
  - language-neutral
decided_by: Owner through issue
issues:
  - https://github.com/maddevsio/i247/issues/366
supersedes:
  - "communication-rules"
superseded_by: null
---

## Context

- Live conventions were scattered across memories and tick prompts; roles need consistent startup guidance and configured languages.

## Decision

- Continuity — retain ADR communication-rules communication catalog, language and transport decisions; clarify queue and steer rationale below.
- Source — [Communication](../../principles.md#communication) links the canonical catalog of rule text and role applicability.
- Briefing — Every output format renders applicable rules; documents and tick prompts link to the briefing instead of copying text.
- Language — Project language governs artifacts; optional role language governs replies; optional agentLanguage overrides the agent channel.
- Defaults — Omitted role language inherits project language; omitted agentLanguage inherits the resolved role language.
- Transport — Cancellation remains a separate workaround pointer; T3 behavior is unchanged.

## Why

- One source prevents drift; explicit channel configuration supports the owner's language while keeping agent exchanges efficient.

- Queue waits behind every earlier queued item and never interrupts; steer interrupts the recipient's in-flight tool call.
- Urgency justifies steer for owner stop, preventing harm, time-critical corrections or unloading a clogged recipient queue.
- An interrupted recipient should retry the tool call once; briefing keeps the canonical rule, with rationale here instead of anecdotes.

## Consequences

- Tests — Cover each role, overrides and fallback; reject duplicated rule text in documents or prompt templates.
- Runtime — No source integrations, scheduler or transport changes are introduced.

- language-neutral — Go: preserve this decision and its observable contract in Go; replace language-specific internals as needed.
