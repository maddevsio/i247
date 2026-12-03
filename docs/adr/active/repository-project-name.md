---
id: "repository-project-name"
title: "Rename only references to this repository"
status: "accepted"
date: "2026-11-11"
tags: ["configuration", language-neutral]
decided_by: "product owner"
issues: ["https://github.com/maddevsio/i247/issues/210"]
supersedes: []
superseded_by: null
---

## Context

- The repository's project id sample survived from an example and does not explain what commands select.
- A blanket replacement in PR #236 also changed generic examples.

## Decision

- Repository id — rename this repository's old project id to i247 (owner update 2026-11-13; #210). The repository slug is unchanged here.
- Generic examples — use neutral placeholders.
- PROJECT — keep required.

## Why

- The sample project id did not identify what commands selected (#210).
- Generic examples do not mean this repository (#210).

## Consequences

- Implementation — audit references individually after #167.
- Persistence — inspect before choosing compatibility handling.
- Other repositories — leave unchanged.

- language-neutral — Go: preserve this decision and its observable contract in Go; replace language-specific internals as needed.
