---
id: "owned-exact-revision-evidence"
title: "Owned exact-revision evidence and explicit recovery"
status: "accepted"
date: "2026-11-13"
tags: ["roles", "github", language-neutral]
decided_by: "product owner"
issues: ["https://github.com/maddevsio/i247/issues/294", "https://github.com/maddevsio/i247/issues/744"]
supersedes: []
superseded_by: null
---

## Context

- The existing principles, worker protocol and AGENTS define ownership and independent evidence.
- Issue #294 classifies those rules as decisions; migration changes no command behavior.

## Decision

- Identity — select role and session at trusted CLI startup, never from operation payloads.
- Ownership — keep one writer per conflicting checkout, file set and PR body; release before reassignment.
- Evidence — name the exact candidate revision and current assignment cycle.
- Review and acceptance — require independent assigned actors; no author or coordinator supplies specialist verdicts.
- Publication — persist state before side effects; retry uncertain operations explicitly.
- External execution — claim no exactly-once guarantee.
- Secrets and local state — never commit credentials or operational state.

## Why

- GitHub operations are not transactional; explicit recovery reconciles uncertain side effects.
- Other reasons — not recorded in the source protocol.

## Consequences

- Command contracts — retain enforced role, ownership, transition and readback details with their implementation owners.
- Entry instructions — keep the concise operational rules in AGENTS.
- Migration — remove repeated decision prose; do not change existing authorization or retry behavior.

- Advisory proof (#744) — keep one-off validation logs, snapshots, reports and evidence out of version control.
- Preservation — retain useful proof in PR receipts or external/ignored storage before deleting incidental artifacts.
- Documentation — require explicit owner request; explain needed product docs and omit boilerplate documentation deliverables from task briefs.
- Advisory scope — agent context only; no runtime, configuration or CI enforcement.

- language-neutral — Go: preserve this decision and its observable contract in Go; replace language-specific internals as needed.
