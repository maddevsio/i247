---
id: "0030"
title: Selective CI with explicit skipped phases
status: accepted
date: 2026-11-13
tags:
  - ci
  - verification
decided_by: Product owner (#361)
issues:
  - https://github.com/maddevsio/i247/issues/361
supersedes: []
superseded_by: null
---

## Context

- Issue #361 requests selective CI without weaker quality gates or evidence.
- The owner allows docs/ADR-only changes on a green base to skip build and dist smoke (#288 clarification).

## Decision

- Plan — diff HEAD against its merge base with origin/main using Git.
- Policy — `.ci-plan.json` lists documentation and ADR paths; only Markdown qualifies.
- Base — require successful main-push CI for that exact merge base before skipping.
- Fallback — config/examples, unknown paths and observation failures select every gate.
- Main — pushes run all gates and the full conformance matrix.
- Documentation — check changed local links, organisation and ADRs.
- Skips — omit typecheck, lint, coverage tests, build, dist smoke, duplicates, dead code and healthgate on verified docs/ADR changes.
- Evidence — retain one required job, exact SHA/run/attempt identity and explicit skipped reasons.
- Local — make quick shares the plan; its full path runs static gates and related tests without coverage.

## Why

- Git avoids another action and uncertain test dependency selection.
- Full runs retain 100% coverage, zero duplicates/dead code and zero raw health findings.

## Consequences

- AC-01 — prove selection with a live docs-only probe after implementation.
- AC-03 — prove the full matrix on the first main push after delivery.
- Review — independent review and acceptance remain required.
