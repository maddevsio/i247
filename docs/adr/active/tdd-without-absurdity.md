---
id: "tdd-without-absurdity"
title: "TDD without absurdity"
status: "accepted"
date: "2026-11-12"
tags: ["verification", "structure", language-neutral]
decided_by: "product owner"
issues: ["https://github.com/maddevsio/i247/issues/291"]
supersedes: []
superseded_by: null
---

## Context

- Factory work — test-first.
- Removal-only tests — assert that removed functionality is absent.
- Source — owner decision, 2026-11-12, in #291.

## Decision

- Behaviour change — write or update the failing test first.
- Removal-only tests (assert something is gone) — allowed in the working branch.
- Removal-only tests — must not reach main.
- Delivered tests — describe behaviour that exists.

## Why

- Removal-only tests in main — dead code: they test nothing that exists (owner, 2026-11-12).
- TDD — kept as the default, without absurd cases (owner, 2026-11-12).

## Consequences

- Reviewers — reject removal-only tests in a PR to main.
- Removal proof — belongs in the PR description/CI log, not in permanent tests.

- language-neutral — Go: retain behavior-first tests and removal-proof policy in Go tests; this policy is not tied to TS/Node.
