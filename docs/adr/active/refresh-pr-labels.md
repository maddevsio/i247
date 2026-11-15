---
id: "refresh-pr-labels"
title: "Refresh other PR labels after delivery"
status: "accepted"
date: "2026-11-12"
tags: ["github", "ci", language-neutral]
decided_by: "product owner"
issues: ["https://github.com/maddevsio/i247/issues/277"]
supersedes: []
superseded_by: null
---

## Context

- PR state labels changed only on publication.
- #277 records PR #236 showing ready-to-deliver while conflicting with main, misleading the owner in the GitHub PR list.

## Decision

- After delivery — refresh other open PR labels to needs-update.
- Refresh budget — use at most one query and one aliased mutation request.
- Full readiness — recompute on each PR's next publication.

## Why

- Stale ready-to-deliver labels misled the owner in the GitHub PR list (#277).

## Consequences

- Labels — preserve unrelated labels.
- Stale/conflicting base — prevent ready-to-deliver.
- Periodic polling — introduce none.

- language-neutral — Go: preserve this decision and its observable contract in Go; replace language-specific internals as needed.
