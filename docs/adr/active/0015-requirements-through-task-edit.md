---
id: "0015"
title: "Change requirements only through task-edit"
status: "accepted"
date: "2026-11-12"
tags: ["roles", "github"]
decided_by: "product owner"
issues: ["https://github.com/maddevsio/project-24-7/issues/130", "https://github.com/maddevsio/project-24-7/issues/291"]
supersedes: []
superseded_by: null
---

## Context

- Comments on #130 added AC-04/AC-05 beyond its requirements snapshot.
- A root-approved narrowing comment later accepted AC-01..AC-03 and moved the extra work elsewhere.

## Decision

- Requirements changes — use task-edit only.
- Comments — do not extend assigned scope.

## Why

- #130 demonstrates ambiguity when comments add acceptance criteria outside the snapshot.
- The owner makes the boundary explicit in #291; informal comment additions cannot silently expand implementation scope.

## Consequences

- Changed snapshot — reread and reconcile through supported commands.
- Comment extras — report to coordinator.
