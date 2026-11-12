---
id: "0010"
title: "Capacity observations stay read-only"
status: "accepted"
date: "2026-11-12"
tags: ["capacity"]
decided_by: "product owner"
issues: ["https://github.com/maddevsio/project-24-7/issues/290"]
supersedes: []
superseded_by: null
---

## Context

- Quota windows alone do not show the owner's available banked resets or credit balances.
- #290 records read-only Codex and Claude evidence and identifies provider data to inspect.

## Decision

- Capacity — display exposed reset counts/expiries and credit balances.
- Reset consumption — never trigger it.
- Missing observations — document as unavailable.

## Why

- Showing these observations lets the owner see recovery resources.
- Automatic reset use and credit budgeting are explicitly out of scope.
- The deeper reason for choosing that boundary is unknown in #290.

## Consequences

- Provider probes — keep read-only.
- Claude consume endpoint — do not call.
- Unknown data — preserve as unknown.
