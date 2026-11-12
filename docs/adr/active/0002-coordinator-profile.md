---
id: "0002"
title: "Coordinators use Claude Opus 5.5"
status: "accepted"
date: "2026-11-12"
tags: ["roles", "configuration"]
decided_by: "product owner"
issues: ["https://github.com/maddevsio/project-24-7/issues/250"]
supersedes: []
superseded_by: null
---

## Context

- Two-target example — coordinator used Codex gpt-6.1-terra.
- Main example, onboarding and live factory — coordinator used Claude Opus.

## Decision

- Coordinator profile — use claude / claude-opus-5-5.
- Other specialist profiles — retain Codex gpt-6.1-sol.

## Why

- Documentation sweep — make examples agree with the owner decision (#250).
- Why — not recorded

## Consequences

- Examples and docs — keep coordinator profiles consistent.
- Other role profiles — leave unchanged.
