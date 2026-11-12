---
id: "0008"
title: "One CI dispatch path"
status: "accepted"
date: "2026-11-12"
tags: ["ci"]
decided_by: "product owner"
issues: ["https://github.com/maddevsio/project-24-7/issues/246"]
supersedes: []
superseded_by: null
---

## Context

- The queue dispatched with durable intent/deduplication, but ci-status suggested a raw workflow invocation.
- Dispatch policy therefore existed in two places.

## Decision

- CI dispatch — share queue dispatch through ci-dispatch.
- Status guidance — suggest that path instead of raw workflow dispatch.
- CI precedence — enforce in the shared path.

## Why

- A separate raw invocation can bypass shared dispatch policy.
- #246 requires one path so priority dispatch and recovery use the same safeguards.
- Running CI is never inferred from a status read.

## Consequences

- Dispatch intent — persist before external requests.
- Priority — cancel only identified queued ordinary runs.
- Running CI — do not interrupt.
