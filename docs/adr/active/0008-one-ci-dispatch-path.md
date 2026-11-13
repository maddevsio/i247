---
id: "0008"
title: "One CI dispatch path"
status: "accepted"
date: "2026-11-12"
tags: ["ci"]
decided_by: "product owner"
issues: ["https://github.com/maddevsio/project-24-7/issues/337", "https://github.com/maddevsio/project-24-7/issues/246"]
supersedes: []
superseded_by: null
---

## Context

- The queue dispatched with durable intent/deduplication, but ci-status suggested a raw workflow invocation.
- Dispatch policy therefore existed in two places.

## Decision

- CI dispatch — share queue dispatch through ci-dispatch.
- Status guidance — suggest that path instead of raw workflow dispatch.
- CI precedence — enforce in the shared path using projects.ci.precedence.
- Default mode — always preserves existing precedence; never disables it.
- Saturation mode — cancel-when-saturated applies precedence at queued plus running workflow count >= projects.ci.runners (default 1).
- Missing observations — refuse incomplete capacity; never infer free capacity.

## Why

- Dispatch policy existed in two places (#246).
- Priority CI precedence — enforce in the single dispatch path (#246).

## Consequences

- Dispatch intent — persist before external requests.
- Priority — cancel only identified queued ordinary runs.
- Running CI — do not interrupt.
