---
id: "0018"
title: "Root supervisor role"
status: "accepted"
date: "2026-11-12"
tags: ["roles", "t3"]
decided_by: "product owner"
issues: ["https://github.com/maddevsio/project-24-7/issues/291"]
supersedes: []
superseded_by: null
---

## Context

- Topology so far — owner (human), root (supervising agent), coordinator, specialist agents.
- principles.md — conflates "Root / product owner".
- Source — owner decision, 2026-11-12.

## Decision

- Root — supervising agent, separate from the human owner.
- Root — the owner's window to the agent team in any topology.
- Root — oversees the factory and discusses product/technical questions; does not do routine work.
- Routine — carried by the coordinator and specialist agents.
- Root profile — Claude Opus 5.5 (claude-opus-5-5), like the coordinator, to start.
- Root — does not merge PRs and does not launch specialists past the coordinator.

## Why

- Owner — prefers working with a supervisor that keeps watch and discusses product/technical questions without routine (owner, 2026-11-12).

## Consequences

- Roles docs and config — describe root separately from the owner.
- Root briefing — follow-up task.
