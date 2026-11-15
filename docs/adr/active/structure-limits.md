---
id: "structure-limits"
title: "Structure limits without suppressions"
status: "accepted"
date: "2026-11-12"
tags: ["structure", "verification", implementation-bound]
decided_by: "product owner"
issues: ["https://github.com/maddevsio/i247/issues/167"]
supersedes: []
superseded_by: null
---

## Context

- Coverage, duplication and dead-code gates did not prevent large functions/modules.
- The issue's probe found complexity above 15 in 50 functions, with a worst value of 146.

## Decision

- Function complexity — enforce maximum 15.
- Function length — enforce maximum 60 lines.
- Nesting depth — enforce maximum 4.
- Module length — enforce maximum 300 lines.
- Length counting — skip blank lines and comments.
- Delivered suppressions — allow none.
- Refactoring — extract responsibilities without behavior changes.

## Why

- Existing gates did not prevent structural degradation (#167).
- Probe — 50 functions exceeded complexity 15; the worst measured 146.

## Consequences

- Behavior and assertions — preserve with 100% coverage.
- Health report — add and explain metric discrepancy in #167.

- implementation-bound (TS/Node) — Go: replace ESLint enforcement with Go tooling while preserving the accepted limits unless a later decision changes them.
