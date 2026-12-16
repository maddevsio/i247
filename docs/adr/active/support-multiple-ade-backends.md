---
id: support-multiple-ade-backends
title: Support multiple ADE backends
status: accepted
date: 2026-12-16
tags:
  - t3
decided_by: product owner
issues:
  - https://github.com/maddevsio/i247/issues/1105
supersedes:
  - complement-t3-code
superseded_by: null
---

## Context

- The original decision placed agent sessions, execution, messaging and wake-ups in T3 Code.
- A project should be able to keep its i247 workflow when using a different ADE. T3 Code and Orca are the first two targets.

## Decision

- ADE — The selected ADE supplies sessions, placement, execution, messaging and wake-ups.
- i247 — Изделие 247 supplies project configuration, roles, workflows, dynamic rules, sensors and plugins.
- Adapters — Put ADE operations and tool guidance behind selectable adapters.
- Routing — Use verified caller context for guidance and recorded backend identity for existing destinations.
- Authority — Offer neutral guidance when the caller or a capability is unknown. Apply the same i247 role, assignment and evidence checks for every backend.

## Why

- One operating model lets projects keep their rules when changing ADEs.
- Backend-specific readback preserves workflow evidence when ADEs expose different operations or delivery guarantees.

## Consequences

- Compatibility — Keep existing T3 configuration and records readable. Route existing T3 operations through its adapter as each path is adapted.
- Verification — Verify Orca workflows before documenting them as supported. Check guidance in T3, Orca and a plain shell.
- Additional backends — Additional ADEs supply their own detection, operations and evidence for the capabilities they support.
