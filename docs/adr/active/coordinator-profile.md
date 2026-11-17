---
id: "coordinator-profile"
title: "Coordinators use Claude Opus 5.5"
status: "accepted"
date: "2026-11-12"
tags: ["roles", "configuration", language-neutral]
decided_by: "product owner"
issues: ["https://github.com/maddevsio/i247/issues/250"]
supersedes: []
superseded_by: null
---

## Context

- Two-target example — coordinator used Codex gpt-6.1-terra.
- Main example, onboarding and live factory — coordinator used Claude Opus.

## Decision

- Coordinator profile — use claude / claude-opus-5-5.
- Other specialist profiles — retain Codex gpt-6.1-sol.

## Why

- Why — not recorded

## Consequences

- Examples and docs — keep coordinator profiles consistent.
- Other role profiles — leave unchanged.
- Worker choices — [PR #583](https://github.com/maddevsio/i247/pull/583) permits ordered worker candidates, represented by profile IDs after [#762](https://github.com/maddevsio/i247/issues/762).
- Fixed profiles — remain the fallback for roles without candidates; see [quota candidates](provider-quota-worker-candidates.md).

- language-neutral — Go: preserve this decision and its observable contract in Go; replace language-specific internals as needed.
