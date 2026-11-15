---
id: "native-github-metadata"
title: "Native GitHub task metadata"
status: superseded
date: "2026-11-12"
tags: ["github", "configuration", language-neutral]
decided_by: "product owner"
issues: ["https://github.com/maddevsio/i247/issues/281", "https://github.com/maddevsio/i247/issues/351"]
supersedes: []
superseded_by: task-field-storage-drivers
---

## Context

- The factory hand-parses and rewrites relation tables and priority/kind labels.
- Native sub-issues, dependencies, types and organization fields were verified available on 2026-11-12.

## Decision

- Parent — use native GitHub sub-issues.
- Dependencies — use native GitHub dependencies.
- Priority — use the native Priority field.
- Kind — use the native issue type.
- Priority policy — keep ranks/switches in config.
- Native properties — use structured native fields for type, priority, parent and dependencies (owner, 2026-11-13).
- Labels — use only for concepts without a native representation.
- Issue workflow — retain `ready`, `backlog`, `waiting`, `in-progress` and `needs-analysis`.
- Categories — retain `finding` and `epic`; stay on GitHub defaults for now.
- Organization types — do not add types under this decision.
- Workflow storage — do not move state to GitHub Projects or custom organization issue fields under this decision.
- PR workflow — retain tool-written `state:*` readiness labels.
- Ownership — issue `in-progress` and PR `state:in-progress` are separate, tool-owned labels.
- Guarded execution metadata — retain.

## Why

- Owner goal — remove description metadata and simplify code (#281).
- Workflow labels — describe admission/ownership, separate from priority and kind.
- PR state labels — describe PR evidence/readiness.

## Consequences

- Implementation/migration — track separately in #281.
- Org fields — leave administration to organization admins.
- Live migration — require approved dry-run/apply and preserve authority/readback.

- Legacy labels — remove `priority:*` and `blocked` memberships from issues and PRs, then delete definitions.
- Live cleanup — supervisor approves and runs the prepared commands after delivery of #351; branch code never migrates live issues.
- Configuration — reject labels duplicating native properties, including `priority:*` and `blocked`.
- Evidence — neither legacy label supplies task priority or dependency decisions.

- language-neutral — Go: preserve this decision and its observable contract in Go; replace language-specific internals as needed.
