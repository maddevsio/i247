---
id: policies-as-code
title: Policies as code
status: accepted
date: '2026-11-15'
tags: [configuration, roles, language-neutral]
decided_by: Product owner direction in issue 610
issues: ['https://github.com/maddevsio/i247/issues/610', 'https://github.com/maddevsio/i247/issues/628']
supersedes: []
superseded_by: null
---

## Context

- Internal guidance is scattered across bootstrap strings, communication rules, sensor configuration and operator messages.
- Consumers need relevant context when acting, without memorizing hidden operating conventions.
- Issues #606 and #616 need one observation at action time and on schedules; #614 needs channel-specific presentation.

## Decision

- Units — Represent internal guidance as versioned rule, sensor, check and context units with typed parameters and applicability.
- Contract — Adopt the [policy design and migration map](../../policies.md), including deterministic rendering and expiry.
- Amendment — Extend [operating policy versus protocol constants](operating-policy-and-protocol.md) to behavioral units.
- Integrity — Preserve that decision's distinction between tunable values and mandatory integrity/protocol invariants.
- Resolution — Compose built-ins, project overrides and declared plugins into an ordered, deduplicated, budgeted set per consumer.
- Effects — Keep observations and rendering separate from effects; checks project owning tool predicates.
- Authority — Disabling a notice cannot disable authorization, evidence validation, independent decisions or mandatory checks.
- Delivery — Use briefing, verb notices, stage entry, schedules and events; reuse sensor observations and thresholds.
- Single source — Render config-dependent rules from effective config; read cheap environment facts live at delivery.
- Runtime state — Use sensor units for live state across delivery points; never maintain current numbers in operator prose.
- Freshness — Every unit declares start, at-delivery, periodic or both, with its delivery reason in the migration map.
- Dependencies — Keep the resolver pure and dependent only on foundation contracts; register domain units at composition time.
- Portability — Embed defaults in the binary; resolve overrides from the target root i247.yaml per #623; keep product context as pointers.

- Full role entry (069d) — Assemble each role's complete briefing from its applicable permissions, rules, thresholds and strategies.
- First message — Its budget governs the split. When the briefing exceeds it, point to the remaining parts and require the agent to read all of them.
- Confirmation — Before the first work instruction, require the role to confirm complete reading. Apply the same requirement at future handover.
- Current delivery — The [briefing command](../../../src/commands/briefing/entry.ts) exposes individual sections and full output via `--section all`.
- Current gate — [T3 role entry](../../../workflows/v9/shared.ts) asks the agent to read the full output and requires `briefingRead: true` before work.

## Why

- A named, validated unit makes ownership, applicability and expiry reviewable.
- One structured observation supports compact agent and human presentations.
- Domain-owned execution preserves existing authority and keeps imports acyclic.

## Consequences

- Scope — This docs-only change ships no resolver or TypeScript configuration; #628 implements the contract, then domain slices adopt it.
- Continuity — Existing communication, sensor, scheduling, workflow and notification decisions remain applicable.
- Workflow — Prose conditions do not become executable expressions.
- Tests — Require per-unit goldens and consumer-resolution tests as units port.
- Unknowns — Missing observations stay unknown; interim units expire only on observed facts.
- Deferred verification — Automatic budget-based splitting and a long-briefing run proving the last part was read before work remain unverified.
