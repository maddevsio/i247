---
id: "lint-repository-structure"
title: "Lint repository structure"
status: "accepted"
date: "2026-11-25"
tags: ["structure", "verification", "implementation-bound"]
decided_by: "supervisor"
issues: ["https://github.com/maddevsio/i247/issues/865"]
supersedes: []
superseded_by: null
---

## Context

- Repository development checks enforce module boundaries, file placement and test ownership. Lint can report a dependency violation at the offending specifier.

## Decision

- Layout, ownership and dependency changes — Check whether Oxlint can enforce the objective part of each change.
- Rule choice — Prefer a built-in rule scoped with overrides, then a suitable existing plugin, then a small local rule for an observed gap.
- Timing — Add the check with the structural change when practical.
- Diagnostics — Report the offending location, the violated boundary and the allowed correction.
- Repository tree — Keep test ownership and immediate file counts in organisation.
- Entrypoint — Keep the fixed `src/main.ts` check in organisation because it examines top-level files of every kind.

## Why

- Oxlint 1.94.0 with `eslint-plugin-boundaries` 7.4.1 and `eslint-import-resolver-typescript` 4.4.5 resolved `.js` specifiers to `.ts` targets.
- The plugin detected nested and normalized imports, type imports, re-exports, dynamic imports, static templates and literal `require`.
- The dependencies rule skipped missing targets in both allowed and forbidden layers. Enabling `checkUnknownLocals` flagged both.
- The built-in `no-restricted-imports` missed `TSImportType`, static templates and literal `require` in the same probe.

## Consequences

- Local import rule — `i247-structure/import-direction` checks normalized paths in `src/github`, `src/config` and `src/output`, even for missing files.
- Diagnostics — Oxlint reports the specifier location and permitted layers.
- Scope — These checks apply during development of i247.
- Go port — Retain the policy with checks suited to Go source and module resolution.
