---
id: "0001"
title: "One verification command"
status: "accepted"
date: "2026-11-11"
tags: ["verification", "ci"]
decided_by: "product owner"
issues: ["https://github.com/maddevsio/project-24-7/issues/337", "https://github.com/maddevsio/project-24-7/issues/207"]
supersedes: []
superseded_by: null
---

## Context

- Verification guidance — two commands: subset and full check.
- Briefing — repository-specific TypeScript/Vitest advice appeared for other projects.

## Decision

- Full verification — make check in exact-SHA CI remains mandatory.
- Local verification — projects.ci.localCheck defaults to full (make check); quick requires make quick before pushing.
- Quick verification — static gates followed by tests related to changed files; full-suite coverage remains required in CI.
- Gate order — adr, typecheck, lint, duplicates, deadcode, healthgate, tests, build. Failures stop before later gates.

## Why

- Agents received inconsistent advice about which command to run (#207).
- Briefing leaked repository-specific verification wording (#207).

## Consequences

- Finished changes — run the full gate.
- Target projects — retain their make check contract.
