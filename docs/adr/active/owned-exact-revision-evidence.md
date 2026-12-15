---
id: "owned-exact-revision-evidence"
title: "Owned exact-revision evidence and explicit recovery"
status: "accepted"
date: "2026-11-13"
tags: ["roles", "github", language-neutral]
decided_by: "product owner"
issues: ["https://github.com/maddevsio/i247/issues/294", "https://github.com/maddevsio/i247/issues/744", "https://github.com/maddevsio/i247/issues/1077"]
supersedes: []
superseded_by: null
---

## Context

- The existing principles, worker protocol and AGENTS define ownership and independent evidence.
- Issue #294 classifies those rules as decisions; migration changes no command behavior.

## Decision

- Identity — select role and session at trusted CLI startup, never from operation payloads.
- GitHub authorization — allow the configured gh writer and verified repository-scoped App under the same role and session rules.
- READY — use gh and enforce any configured trusted approvers and freshness.
- Ownership — keep one writer per conflicting checkout, file set and PR body; release before reassignment.
- Evidence — name the exact candidate revision and current assignment cycle.
- Review and acceptance — require independent assigned actors; no author or coordinator supplies specialist verdicts.
- Publication — persist state before side effects; retry uncertain operations explicitly.
- Reconciliation — settle pending publications under the original GitHub identity before handoff.
- Historical evidence — retain completed authorship and exact candidate references after handoff.
- Local writer locks — coordinate cooperating processes on one host. Assign exclusive resource ownership explicitly across hosts.
- External execution — claim no exactly-once guarantee.
- Secrets and local state — never commit credentials or operational state.

## Why

- GitHub operations are not transactional; explicit recovery reconciles uncertain side effects.
- Other reasons — not recorded in the source protocol.

## Consequences

- Command contracts — retain enforced role, ownership, transition and readback details with their implementation owners.
- Entry instructions — keep the concise operational rules in AGENTS.
- Migration — keep existing gh authentication by default and inspect pending receipts before enabling the App for a resource.

- Advisory — keep one-off proof off git; save PR/ignored proof before deletion; docs: owner asks, explain need; no task-brief doc boilerplate; no enforcement.

- language-neutral — Go: preserve this decision and its observable contract in Go; replace language-specific internals as needed.
