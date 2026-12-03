---
id: task-field-storage-drivers
title: Task field storage drivers with native default
status: accepted
date: '2026-11-15'
tags:
- github
- configuration
- language-neutral
decided_by: Approved issue scope; implementation PRs cited below
issues:
- https://github.com/maddevsio/i247/issues/586
- https://github.com/maddevsio/i247/issues/587
supersedes:
- native-github-metadata
superseded_by: null
---

## Context

- Native-only metadata excludes repositories without organization types/fields.
- Approved issues #586/#587 are backlog at this snapshot; no implementation PR has landed.
- Implementation evidence — none yet; the approved issues are the decision source.

## Decision

- Boundary — read/write type, priority, state and dependency/block relations through a task-fields driver; native remains the default.
- Labels alternative — approved scope uses `type:*`, `priority:*`, existing state labels and managed-body dependencies where native facilities are absent.
- Native installations — retain native parent/dependency/type/priority policy and tool-owned workflow labels from the previous decision.

## Why

- A configurable alternative removes the universal native requirement without migrating current installations.

## Consequences

- Implementation — #586/#587 remain pending; driver migration is out of scope.
- Current main — native metadata remains in use; do not configure labels before the driver ships.

- language-neutral — Go: preserve this decision and its observable contract in Go; replace language-specific internals as needed.
