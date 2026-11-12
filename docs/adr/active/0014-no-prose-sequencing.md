---
id: "0014"
title: "No sequencing rules in coordinator instructions"
status: "accepted"
date: "2026-11-12"
tags: ["roles", "t3"]
decided_by: "product owner"
issues: ["https://github.com/maddevsio/project-24-7/issues/147", "https://github.com/maddevsio/project-24-7/issues/291"]
supersedes: []
superseded_by: null
---

## Context

- Row 12 of #147 records four idle implementers with unstarted scope after prose rules such as docs later and one candidate at a time.

## Decision

- Coordinator instructions — carry no X-after-Y sequencing rules.
- Serialization — keep only CI/delivery serial.
- Conflicts — resolve in the later PR.

## Why

- The incident in #147 shows that prose sequencing left available implementers idle and required owner intervention.
- The root removed those rules and directed the coordinator to briefing guidance.

## Consequences

- Ownership/dependencies — respect actual task constraints.
- Work — keep moving within those constraints.
- Scheduler — introduce none.
