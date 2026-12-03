---
id: "one-ci-dispatch-path"
title: "One CI dispatch path"
status: "accepted"
date: "2026-11-12"
tags: ["ci", language-neutral]
decided_by: "product owner"
issues: ["https://github.com/maddevsio/i247/issues/337", "https://github.com/maddevsio/i247/issues/246"]
supersedes: []
superseded_by: null
---

## Context

- The queue dispatched with durable intent/deduplication, but ci-status suggested a raw workflow invocation.
- Dispatch policy therefore existed in two places.

## Decision

- CI dispatch — share queue dispatch through ci-dispatch.
- Status guidance — suggest that path instead of raw workflow dispatch.
- CI precedence — ordinary dispatch proceeds with priority notices ([PR #490](https://github.com/maddevsio/i247/pull/490)).
- Default mode — always preserves existing precedence; never disables it.
- Saturation mode — cancel-when-saturated applies precedence at queued plus running workflow count >= projects.ci.runners (default 1).
- Missing observations — preserve unknown capacity; report advisory notices rather than inferring free capacity.

## Why

- Dispatch policy existed in two places (#246).
- Priority CI precedence — enforce in the single dispatch path (#246).

## Consequences

- Dispatch intent — persist before external requests.
- Priority — cancel only identified queued ordinary runs.
- Running CI — do not interrupt.

- Occupancy — [PR #459](https://github.com/maddevsio/i247/pull/459) tolerates count/list mismatches.
- Admission — [PR #465](https://github.com/maddevsio/i247/pull/465) makes lane/quota checks advisory.
- Safety — persisted intent and queued-run cancellation retain their checks.

- language-neutral — Go: preserve this decision and its observable contract in Go; replace language-specific internals as needed.
