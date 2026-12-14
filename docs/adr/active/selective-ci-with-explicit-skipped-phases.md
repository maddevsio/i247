---
id: "selective-ci-with-explicit-skipped-phases"
title: Selective CI with explicit skipped phases
status: accepted
date: 2026-11-13
tags:
  - ci
  - verification
  - language-neutral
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

- Plan — diff the merge candidate against its verified parent on the resolved target branch.
- Head plans — local quick and ordinary head checks diff HEAD against its merge base with origin/main.
- Policy — `.ci-plan.json` lists documentation and `ADR` paths; only Markdown qualifies.
- Base — require a successful push on the target branch at the exact merge base before skipping.
- Fallback — config/examples, unknown paths and observation failures select every gate.
- Push checks — main and dev run all gates and full conformance unless full candidate CI already verified the delivered tree.
- Delivery — exact-head CI containing current main runs full conformance whenever code/config/CLI output can change.
- Integration — heads proven behind main skip conformance explicitly; delivery guards require current main and exact-head green CI.
- Pushes — ordinary PR pushes do not dispatch the full matrix; explicit factory dispatch is the candidate verification boundary.
- Documentation — check changed local links, organisation and ADRs.
- Skips — omit lint with type checking, coverage tests, build, dist smoke, full conformance, duplicates, dead code and healthgate on verified docs/ADR changes.
- Finding — #376 and #148 row 8 show that green unit suites and per-verb smoke can miss semantic conformance conflicts.
- Evidence — retain one required job, exact SHA/run/attempt identity and explicit skipped reasons.
- Local — make quick shares the plan; its full path runs static gates and related tests without coverage.

## Why

- Git avoids another action and uncertain test dependency selection.
- Full runs retain 100% coverage, zero duplicates/dead code and zero raw health findings.

## Consequences

- AC-01 — prove selection with a live docs-only probe after implementation.
- AC-03 — prove the full matrix on the first main push after delivery.
- Review — independent review and acceptance remain required.

- language-neutral — Go: preserve this decision and its observable contract in Go; replace language-specific internals as needed.
