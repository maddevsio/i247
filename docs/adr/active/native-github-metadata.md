---
id: "native-github-metadata"
title: "Native GitHub task metadata"
status: "accepted"
date: "2026-11-12"
tags: ["github", "configuration"]
decided_by: "product owner"
issues: ["https://github.com/maddevsio/i247/issues/281"]
supersedes: []
superseded_by: null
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
- Workflow labels — retain.
- Guarded execution metadata — retain.

## Why

- Owner goal — remove description metadata and simplify code (#281).
- Workflow labels — describe admission/ownership, separate from priority and kind.
- PR state labels — describe PR evidence/readiness.

## Consequences

- Implementation/migration — track separately in #281.
- Org fields — leave administration to organization admins.
- Live migration — require approved dry-run/apply and preserve authority/readback.
