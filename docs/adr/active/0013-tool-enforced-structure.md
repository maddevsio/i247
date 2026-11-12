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

- Structure degradation — existing gates did not prevent it (#167).
- Report-only health metric — drives no gate (#273).

## Decision

- Structure — enforce with ESLint, duplicate and dead-code checkers.
- Prose SOLID/DRY/KISS instructions — do not treat as enforcement.

## Why

- Prose instructions get compacted away during long tasks (#291).
- Report-only metrics get ignored (#273).

## Consequences

- Gates — keep executable and test-covered.
- Health baseline — leave #273 implementation to its own task.
