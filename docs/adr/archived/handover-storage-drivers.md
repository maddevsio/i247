---
id: handover-storage-drivers
title: Handover storage drivers
status: deprecated
date: 2026-11-15
tags:
  - roles
  - configuration
  - github
  - language-neutral
decided_by: Approved issue scope; implementation PRs cited below
issues:
  - https://github.com/maddevsio/i247/issues/437
supersedes: []
superseded_by: null
---

## Context

- Replacement agents need visible context without recreating authority.
- Evidence — [PR #454](https://github.com/maddevsio/i247/pull/454), [PR #498](https://github.com/maddevsio/i247/pull/498).

## Decision

- Storage — isolate read/append behind `HandoverDriver`; ship GitHub comments on a dedicated configured issue.
- Read — return latest record per role and board pointer; rebuild inventory only on explicit request.
- Authority — records supply context, never assignments or independent decisions.

## Why

- A narrow storage boundary permits another store without changing role selection.

## Consequences

- Record — Without storage return empty records; inspect failed writes before retrying because comments can duplicate.

- language-neutral — Go: preserve this decision and its observable contract in Go; replace language-specific internals as needed.
