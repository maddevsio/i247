---
id: "supervisor-briefing-owns-startup-and-supervision-guidance"
title: Supervisor briefing owns startup and supervision guidance
status: accepted
date: 2026-11-13
tags:
  - roles
  - configuration
  - language-neutral
decided_by: Owner through issue #366
issues:
  - https://github.com/maddevsio/i247/issues/366
supersedes: []
superseded_by: null
---

## Context

- A new supervisor needs executable role guidance without private memory; issue #366 identifies stale and worker-only briefing lines.

## Decision

- Source — extend the existing supervisor guidance and briefing renderer, retaining the communication catalog from ADR communication-rules.
- Policy — optional supervision config declares the active implementer ceiling and feature freeze; omission stays unknown.
- Operations — supervisor policy fields use schema operational metadata and the existing overlay stores.
- Admission — supervision config is briefing guidance, not new assignment enforcement.
- Resume — briefing names the handover log, tick duties, findings and stop/resume; the supervisor keeps main read-only.

## Why

- One role source avoids copied owner rules and restart dependence on private memory.

## Consequences

- Tests — exercise rendered supervisor guidance, config overrides and unknown defaults, while preserving other role briefings.
- Delivery — independent review, acceptance and a supervisor "Supervisor OK" PR comment after reading the briefing are required.

- language-neutral — Go: preserve this decision and its observable contract in Go; replace language-specific internals as needed.
