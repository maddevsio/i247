---
id: "0024"
title: "Exact-candidate CI evidence"
status: "accepted"
date: "2026-11-13"
tags: ["ci", "verification"]
decided_by: "product owner"
issues: ["https://github.com/maddevsio/project-24-7/issues/207", "https://github.com/maddevsio/project-24-7/issues/246", "https://github.com/maddevsio/project-24-7/issues/294"]
supersedes: []
superseded_by: null
---

## Context

- The manual CI guide records explicit feature-candidate dispatch and native exact-revision evidence.
- ADR 0001 owns the one full verification command; ADR 0008 owns the shared dispatch path.

## Decision

- Feature candidates — dispatch explicitly after local make check; feature pushes and PRs do not start CI.
- Main — retain push-triggered verification.
- Candidate — verify checkout, run and expected SHA plus supplied PR identity before installation.
- Evidence — use the configured workflow current-attempt required jobs for the exact candidate.
- Reuse — reuse verified exact-SHA green evidence; wait for applicable pending runs.
- Unknown — never treat missing or unverifiable observations as green or permission to dispatch.

## Why

- A moved ref must not verify a different candidate than the requested revision.
- An older successful attempt or optional report must not override the current native run state.

## Consequences

- Workflow mechanics — generate runner, trigger, concurrency and timeout references from their implementation owners.
- Dispatch — use ADR 0008 shared-path policy and persisted intent; inspect failures before an explicit retry.
- Acceptance — green CI supplies exact-candidate check evidence, not independent product acceptance.
