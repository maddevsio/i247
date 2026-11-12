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

- The two-target example named Codex gpt-6.1-terra for the coordinator while the main example, onboarding and live factory used Claude Opus.

## Decision

- Coordinator profile — use claude / claude-opus-5-5.
- Other specialist profiles — retain Codex gpt-6.1-sol.

## Why

- The owner selected this profile.
- The reason for preferring Opus over alternative models is unknown in #250
- the recorded reason for the documentation sweep is consistency with the owner decision and live factory.

## Consequences

- Examples and docs — keep coordinator profiles consistent.
- Routing heuristics — introduce none.
