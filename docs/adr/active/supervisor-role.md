---
id: "supervisor-role"
title: "Supervisor role"
status: "accepted"
date: "2026-11-12"
tags: ["roles", "t3", language-neutral]
decided_by: "product owner"
issues: ["https://github.com/maddevsio/i247/issues/291"]
supersedes: []
superseded_by: null
---

## Context

- Topology so far — owner (human), supervisor (supervising agent), coordinator, specialist agents.
- principles.md — conflates the supervising agent and product owner.
- Source — owner decision, 2026-11-12.

## Decision

- Role name — supervisor (was root).
- Supervisor — supervising agent, separate from the human owner.
- Supervisor — the owner's window to the agent team in any topology.
- Supervisor — oversees the factory and discusses product/technical questions; does not do routine work.
- Routine — carried by the coordinator and specialist agents.
- Supervisor profile — Claude Opus 5.5 (claude-opus-5-5), like the coordinator, to start.
- Supervisor — does not merge PRs and does not launch specialists past the coordinator.

## Why

- Name — clearer to users ("супер" in Russian); "owner" already means the assignment owner in task-status and publications (owner, 2026-11-12).
- Owner — prefers working with a supervisor that keeps watch and discusses product/technical questions without routine (owner, 2026-11-12).

## Consequences

- Roles docs and config — describe supervisor separately from the owner.
- Supervisor briefing and onboarding — describe duties, limits and supported commands (#296).

- language-neutral — Go: preserve this decision and its observable contract in Go; replace language-specific internals as needed.
