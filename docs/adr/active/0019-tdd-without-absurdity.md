---
id: "0019"
title: "TDD without absurdity"
status: "accepted"
date: "2026-11-12"
tags: ["verification"]
decided_by: "product owner"
issues: ["https://github.com/maddevsio/project-24-7/issues/291"]
supersedes: []
superseded_by: null
---

## Context

- Source — owner decision, 2026-11-12, in #291.
- Removal-only tests — assert that removed functionality is gone.

## Decision

- Behaviour tests — write first (owner, 2026-11-12).
- Removal-only tests — allow in the working branch (owner, 2026-11-12).
- Main — exclude tests that only assert removed functionality is gone (owner, 2026-11-12).

## Why

- Removal-only tests — become dead code in main (owner, 2026-11-12).

## Consequences

- Delivery — remove removal-only assertions before they reach main.
