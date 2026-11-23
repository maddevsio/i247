---
id: "one-verification-command"
title: "One verification command"
status: "accepted"
date: "2026-11-11"
tags: ["verification", "ci", language-neutral]
decided_by: "product owner"
issues: ["https://github.com/maddevsio/i247/issues/337", "https://github.com/maddevsio/i247/issues/207", "https://github.com/maddevsio/i247/issues/288"]
supersedes: []
superseded_by: null
---

## Context

- Verification guidance — two commands: subset and full check.
- Briefing — repository-specific TypeScript/Vitest advice appeared for other projects.

## Decision

- Full verification — make check in exact-SHA CI remains mandatory.
- Delivered tree — main pushes link the green merge-result run with the same tree; unknown or mismatched evidence runs full checks.
- Local verification — projects.ci.localCheck defaults to full (make check); quick requires make quick before pushing.
- Quick verification — static gates followed by tests related to changed files; full-suite coverage remains required in CI.
- Gate order — adr, lint with type checking, duplicates, deadcode, healthgate, tests, build. Failures stop before later gates.
- Executable smoke — every mandatory check runs one successful built-binary invocation per verb and validates its response schema; target at most 30 seconds.
- Full conformance — separate phase for recorded success/refusal/retry cases on main-push CI and before harness install/update.
- Main failures — the owner of the last delivered change fixes a failed main conformance phase.

## Why

- Agents received inconsistent advice about which command to run (#207).
- Briefing leaked repository-specific verification wording (#207).

## Consequences

- Finished changes — run the full gate.
- Target projects — retain their make check contract.

- language-neutral — Go: preserve this decision and its observable contract in Go; replace language-specific internals as needed.
