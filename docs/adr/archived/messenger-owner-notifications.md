---
id: messenger-owner-notifications
title: Messenger owner notification channels
status: deprecated
date: 2026-11-15
tags:
  - roles
  - configuration
  - language-neutral
decided_by: Approved issue scope; implementation PRs cited below
issues:
  - https://github.com/maddevsio/i247/issues/560
supersedes: []
superseded_by: null
---

## Context

- Issue #560 adds owner channels; PR #563 merged during this reconciliation.
- Evidence — [PR #563](https://github.com/maddevsio/i247/pull/563).

## Decision

- Transport — add a notification driver boundary and Telegram adapter for schedule digests, act-now alerts and explicit sends.
- Policy — gate human sends by configured human-contact policy and resolve sender tags from trusted assignments.
- Secrets — use private file/environment references.

## Why

- Owner notifications need a configured delivery destination outside T3 conversations.

## Consequences

- Record — PR #563 ships this scope; post-landing live receipt remains separate evidence.

- language-neutral — Go: preserve this decision and its observable contract in Go; replace language-specific internals as needed.
