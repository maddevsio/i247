---
id: notify-by-default-and-restrict-only-with-certain-capacity-evidence
title: Notify by default and restrict only with certain capacity evidence
status: accepted
date: 2026-11-13
tags:
  - capacity
decided_by: Product owner
issues:
  - https://github.com/maddevsio/i247/issues/383
supersedes:
  - ordered-throttle-remedies
  - available-credits-precede-resets-in-configured-remedy-order
superseded_by: null
---

## Context

- On 2026-11-13 thresholds capped unrelated implementers and CI while the owner made the actual quota decisions.
- #383 requires notification first and restrictions only with explicit policy and certain evidence.

## Decision

- Default — omitted strategy is `notify`; crossed levels persist as notices without limiting admission or CI.
- Communication — the coordinator relays a newly observed notice to the supervisor in one line.
- Remedies — explicitly configured credits and resets use declared order and fresh availability.
- Fallback — unavailable remedies fall back to the level strategy; a restrictive list terminator is optional.
- Reset planning — a planned reset is a notice without a cap; consumption requires the trusted coordinator.
- Reset safety — retain fresh identity checks, durable intent, shared exclusion, reserve/window accounting and explicit retry.
- Exhaustion — shipped policies stop below 1% remaining after available explicit remedies.
- Evidence — unknown availability never authorizes spending or a new restriction.
- Opt-in — explicit `narrow` retains its global implementation/CI limits and hysteresis.
- Compatibility — explicit legacy `spendCredits` stays visibility-only; configured remedy order takes precedence.
- Spending — planning does not consume credits or resets; retain existing recovery and secret-handling rules.
- Rollout — new restrictions start in notify mode and need field evidence before activation.

## Why

- The owner can act on notices without speculative limits blocking work that restores capacity.
- Near exhaustion the provider would stop anyway; earlier concurrency limits require explicit operator intent.

## Consequences

- Defaults — shipped configuration changes without modifying operational stores or executing live reset/consume operations.
- Live policy — record proposed settings in the PR for the owner to apply later.
- Follow-up — re-evaluate #379 in a comment; role routing remains separate from this implementation.
