---
id: "untrusted-npm-content-cache"
title: "Untrusted npm content cache"
status: "accepted"
date: "2026-11-13"
tags: ["ci", "verification", implementation-bound]
decided_by: "delegated product owner (#18, 2026-11-10 disposition)"
issues: ["https://github.com/maddevsio/i247/issues/18", "https://github.com/maddevsio/i247/issues/294"]
supersedes: []
superseded_by: null
---

## Context

- Issue #18 authorizes a bounded best-effort untrusted optimization, superseding its historical trusted-hit prerequisite.
- Other same-UID writers, runner cleanup policy, general persistence and historical RS-03 isolation remain unverified.
- A bounded diagnostic observed HOME mode 0750, npm/_cacache mode 0755, no symlinks and a marker surviving for roughly three minutes.
- Historical warm-skip/cloud-HIT receipt at 7dd0f95dd6eb8433771cf3d766cf872fddf3ba7c:
- https://github.com/maddevsio/i247/issues/18#issuecomment-6779067673

## Decision

- Cache — reuse npm content as untrusted hints, never cached installation output or node_modules.
- Every run — execute real locked npm ci and the full make check; a hint is never passing evidence.
- Integrity failures — allow ordinary npm verification/refetch or visible failure; do not hide installation errors.
- Scope — change no runner, global, organization or unrelated-project configuration.
- Isolation — claim no protection against a hostile process under the same UID.

## Why

- The owner authorized reduced repeated downloads without waiting for unavailable trust-writer and cleanup facts (#18).
- Content-addressed integrity and namespace/mode checks do not isolate a hostile same-UID process.

## Consequences

- Evidence — historical persistence and cloud receipts do not prove a new candidate or general cache availability.
- Fixture archive copies — establish recovery behavior, not an actual GitHub cloud HIT.
- Removed smoke — preserve historical disabled smoke/discovery runs and refs; dispatch no replacement as part of migration.
- New candidates — require exact-revision gates, independent decisions and applicable hosted evidence.
- Mechanics — keep identity, hint, archive, staging and failure behavior with the workflow source.
