---
id: "exact-candidate-ci"
title: "Exact-candidate CI evidence"
status: "accepted"
date: "2026-11-13"
tags: ["ci", "verification", language-neutral]
decided_by: "product owner"
issues: ["https://github.com/maddevsio/i247/issues/207", "https://github.com/maddevsio/i247/issues/246", "https://github.com/maddevsio/i247/issues/294"]
supersedes: []
superseded_by: null
---

## Context

- The manual CI guide records explicit feature-candidate dispatch and native exact-revision evidence.
- ADR one-verification-command owns the one full verification command; ADR one-ci-dispatch-path owns the shared dispatch path.

## Decision

- Feature candidates — dispatch explicitly after the configured local gate; feature pushes and PRs do not start CI.
- Local gate — i247 uses `make quick`; exact-SHA CI runs `make check` ([PR #458](https://github.com/maddevsio/i247/pull/458)).
- Main — retain push-triggered verification.
- Candidate — verify checkout, run and expected SHA plus supplied PR identity before installation.
- Evidence — use the configured workflow current-attempt required jobs for the exact candidate.
- Reuse — reuse verified exact-SHA green evidence; wait for applicable pending runs.
- Unknown — never treat missing or unverifiable observations as green or permission to dispatch.

## Why

- A moved ref must not verify a different candidate than the requested revision.
- An older successful attempt or optional report must not override the current native run state.

## Consequences

- Workflow mechanics — read runner, trigger, concurrency and timeout settings in the workflow source.
- Dispatch — use ADR one-ci-dispatch-path shared-path policy and persisted intent; inspect failures before an explicit retry.
- Acceptance — green CI supplies exact-candidate check evidence, not independent product acceptance.

- language-neutral — Go: preserve this decision and its observable contract in Go; replace language-specific internals as needed.
