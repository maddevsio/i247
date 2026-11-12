---
id: "0013"
title: "Enforce structure with tools rather than prose"
status: "accepted"
date: "2026-11-12"
tags: ["structure", "verification"]
decided_by: "product owner"
issues: ["https://github.com/maddevsio/project-24-7/issues/167", "https://github.com/maddevsio/project-24-7/issues/273", "https://github.com/maddevsio/project-24-7/issues/291"]
supersedes: []
superseded_by: null
---

## Context

- Existing gates did not catch structural degradation (#167); a report-only metric can be ignored (#273).
- The updated #291 snapshot records the owner's additional reason: prose instructions are compacted away during long tasks.

## Decision

- Structure — enforce with ESLint, duplicate and dead-code checkers.
- Prose SOLID/DRY/KISS instructions — do not treat as enforcement.

## Why

- Prose gets compacted and cannot be trusted over long tasks, as the owner states in #291.
- #167 supplies measurable limits; #273 explains why a score that drives no gate gets ignored.

## Consequences

- Gates — keep executable and test-covered.
- Health baseline — leave #273 implementation to its own task.
