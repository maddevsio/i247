---
id: "0005"
title: "Structure limits without suppressions"
status: "accepted"
date: "2026-11-12"
tags: ["structure", "verification"]
decided_by: "product owner"
issues: ["https://github.com/maddevsio/project-24-7/issues/167"]
supersedes: []
superseded_by: null
---

## Context

- Coverage, duplication and dead-code gates did not prevent large functions/modules.
- The issue's probe found complexity above 15 in 50 functions, with a worst value of 146.

## Decision

- ESLint limits — enforce complexity 15, function 60 lines, depth 4, module 300 lines.
- Delivered suppressions — allow none.
- Refactoring — extract responsibilities without behavior changes.

## Why

- Existing quality gates did not catch structural degradation.
- The owner chose one large trial PR with per-module commits
- temporary bulk suppressions are only a migration aid inside that draft
- not an acceptable delivered state.

## Consequences

- Behavior and assertions — preserve with 100% coverage.
- Health report — add and explain metric discrepancy in #167.
