---
id: notify-by-default-and-restrict-only-with-certain-capacity-evidence
title: Notify by default and restrict only with certain capacity evidence
status: accepted
date: 2026-11-13
tags:
  - capacity
  - language-neutral
decided_by: Product owner
issues:
  - https://github.com/maddevsio/i247/issues/383
  - https://github.com/maddevsio/i247/issues/379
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
- Exhaustion — shipped policies stop below 1% remaining after available explicit remedies, except Claude’s 5-hour window which stops below 5%.
- Evidence — unknown availability never authorizes spending or a new restriction.
- Provider scope — resolve roles through `roles.<role>.profile` and `profiles.<profile>.provider`; capacity lists affected roles for each active threshold.
- Opt-in — `narrow` caps only implementation roles (`work.submit`) on that provider, retaining hysteresis.
- Coordination — use existing reset and stop; narrow does not cap coordination work.
- CI — no model-provider role consumes CI today; provider thresholds never reduce CI lanes or delivery queue attempts.
- GitHub — thresholds retain shared implementation/CI limits.
- Compatibility — explicit legacy `spendCredits` stays visibility-only; configured remedy order takes precedence.
- Spending — planning does not consume credits or resets; retain existing recovery and secret-handling rules.
- Rollout — new restrictions start in notify mode and need field evidence before activation.

- Observation — a crossed threshold records window, identity and freshness; it grants no action authority.
- Effective decision — candidate selection and advice share the existing ordered remedy evaluator and selected installation policy.
- Continuation — fresh available configured credits permit the selected profile to continue with no operator action.
- Notification — notify requires configured coordinator notification handling, never mandatory fallback.
- Alternatives — effective stop or applicable narrow permits the next configured ordered candidate without new owner approval.
- Authority — unconfigured provider/model changes require explicit authority; threshold alone grants no credits or RESET consumption.
- Retention — unknown/stale facts grant no new spending or restriction; retain supported identity and hysteresis decisions.
- Cached credits — label last known and unresolved; never render fresh spending permission or a new stop.
- Advice scope — true stop names provider/roles and existing recovery actor; assignment stays advisory, with no new provider CI gate.
- Installation — no global Codex/credits assumption; retain intentional product CLI and existing integrity checks.

## Why

- The owner can act on notices without speculative limits blocking work that restores capacity.
- Near exhaustion the provider would stop anyway; earlier concurrency limits require explicit operator intent.

## Consequences

- Defaults — shipped configuration changes without modifying operational stores or executing live reset/consume operations.
- Live policy — record proposed settings in the PR for the owner to apply later.
- Claude policy — restore 5-hour notify below 20%, stop below 5%, and existing weekly resets; coordinator owns operational rollout.
- Admission — [PR #465](https://github.com/maddevsio/i247/pull/465) makes quota-stop, missing throttle data and lane occupancy advisory.
- Precedence — [PR #490](https://github.com/maddevsio/i247/pull/490) permits ordinary CI with priority notices.
- Retained gates — explicit narrow queue bounds, identity, ownership and delivery checks remain.
- Provider roles — [PR #550](https://github.com/maddevsio/i247/pull/550) scopes provider strategies to configured roles.

- language-neutral — Go: preserve this decision and its observable contract in Go; replace language-specific internals as needed.
