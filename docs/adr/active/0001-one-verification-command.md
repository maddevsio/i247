---
id: "0001"
title: "One verification command"
status: "accepted"
date: "2026-11-11"
tags: ["verification", "ci"]
decided_by: "product owner"
issues: ["https://github.com/maddevsio/project-24-7/issues/207"]
supersedes: []
superseded_by: null
---

## Context

- Local guidance alternated between a changed-file subset and the full check.
- Briefing even described this repository's TypeScript/Vitest subset to other projects.

## Decision

- Verification command — use make check locally and in CI on the exact SHA.
- Subset command — remove it and its guidance.

## Why

- Keeping two commands was rejected because agents received inconsistent advice and project-specific verification wording leaked into other projects
- (#207).

## Consequences

- Finished changes — run the full gate.
- Target projects — retain their make check contract.
