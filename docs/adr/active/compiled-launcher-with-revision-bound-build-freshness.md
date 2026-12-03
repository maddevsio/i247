---
id: "compiled-launcher-with-revision-bound-build-freshness"
title: Compiled launcher with revision-bound build freshness
status: accepted
date: 2026-11-13
tags:
  - cli
  - implementation-bound
decided_by: Product owner (#372)
issues:
  - https://github.com/maddevsio/i247/issues/372
supersedes: []
superseded_by: null
---

## Context

- Issue #372 requires faster startup without stale execution, including packaged installs.

## Decision

- Entry — use a Node launcher and source-mapped compiled dist.
- Freshness — compare HEAD plus dirty-tree hash before importing main; rebuild mismatches.
- Dependencies — check when the lockfile hash changes or the dependency marker is missing.
- Receipts — the installer writes the lock hash only after successful npm ci with the lock unchanged; waiters verify that hash.
- Migration — ignore old launcher-owned stamps; only installer-owned dependencies-installed.json proves the lock.
- First admission — missing dependency hash evidence forces a locked install regardless of marker timestamps.
- Package — ship dist; run without Git, tsx, or a runtime build.
- Platforms — npm supplies native shims, including Windows cmd and PowerShell shims.
- Build — refuse concurrent builders and changes during compilation; stamp only complete output.

## Why

- Removing shell helpers and tsx preserves CLI decisions and output.
- Content fingerprints detect edits even when timestamps are preserved.

## Consequences

- Cleanup — remove stale compiled files while retaining quality reports.
- Recovery — inspect abandoned build locks before removing them and retrying.
- Verification — retain full parity, coverage, duplicate, dead-code and health gates.

- implementation-bound (TS/Node) — Go: replace Node/dist/npm bootstrap with a revision-bound Go binary and explicit build/install freshness.
