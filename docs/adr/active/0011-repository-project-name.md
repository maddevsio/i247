---
id: "0011"
title: "Rename only references to this repository"
status: "accepted"
date: "2026-11-11"
tags: ["configuration"]
decided_by: "product owner"
issues: ["https://github.com/maddevsio/project-24-7/issues/210"]
supersedes: []
superseded_by: null
---

## Context

- The repository's project id sample survived from an example and does not explain what commands select.
- A blanket replacement in PR #236 also changed generic examples.

## Decision

- Repository id — rename this repository's sample id to project-24-7.
- Generic examples — use neutral placeholders.
- PROJECT — keep required.

## Why

- The owner rejected the blanket replacement on 2026-11-12 because generic examples are not this repository.
- Naming every example project-24-7 misrepresents its purpose.

## Consequences

- Implementation — audit references individually after #167.
- Persistence — inspect before choosing compatibility handling.
- Other repositories — leave unchanged.
