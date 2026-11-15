---
id: configurable-sensor-registry
title: Configurable sensor registry
status: accepted
date: '2026-11-15'
tags:
- configuration
- capacity
- language-neutral
decided_by: Approved issue scope; implementation PRs cited below
issues:
- https://github.com/maddevsio/i247/issues/438
- https://github.com/maddevsio/i247/issues/444
- https://github.com/maddevsio/i247/issues/451
- https://github.com/maddevsio/i247/issues/493
- https://github.com/maddevsio/i247/issues/505
supersedes: []
superseded_by: null
---

## Context

- Decisions need measured capacity, lifecycle timing, conflicts and startup friction.
- Evidence — [PR #453](https://github.com/maddevsio/i247/pull/453), [PR #475](https://github.com/maddevsio/i247/pull/475),
- Evidence — [PR #478](https://github.com/maddevsio/i247/pull/478), [PR #498](https://github.com/maddevsio/i247/pull/498),
- Evidence — [PR #507](https://github.com/maddevsio/i247/pull/507), [PR #522](https://github.com/maddevsio/i247/pull/522),
- Evidence — [PR #526](https://github.com/maddevsio/i247/pull/526), [PR #565](https://github.com/maddevsio/i247/pull/565).

## Decision

- Registry — reuse built-in readers and allow configured argv commands returning JSON without a shell.
- Policy — configure enablement, audiences and numeric above-threshold paths; missing observations stay unknown.
- Output — share compact briefs with scheduler digests, expose structured data and schemas, and bound independent observation time.

## Why

- One observation contract supports current and future projects without an agent loop.

## Consequences

- Record — Samples and proxies (including startup keyword counts) do not prove causes; tune thresholds using observations.

- language-neutral — Go: preserve this decision and its observable contract in Go; replace language-specific internals as needed.
