---
id: "no-prose-sequencing"
title: "No sequencing rules in coordinator instructions"
status: "accepted"
date: "2026-11-12"
tags: ["roles", language-neutral]
decided_by: "product owner"
issues: ["https://github.com/maddevsio/i247/issues/147", "https://github.com/maddevsio/i247/issues/291"]
supersedes: []
superseded_by: null
---

## Context

- Prose sequencing — four implementers had unstarted scope but remained idle (#147 row 12).

## Decision

- Coordinator instructions — carry no X-after-Y sequencing rules.
- Serialization — keep only CI/delivery serial.
- Conflicts — resolve in the later PR.

## Why

- Owner intervention — required to wake the coordinator (#147 row 12).

## Consequences

- Ownership/dependencies — respect actual task constraints.
- Work — keep moving within those constraints.

- language-neutral — Go: preserve this decision and its observable contract in Go; replace language-specific internals as needed.
