---
id: "operational-configuration-stores"
title: Operational configuration stores
status: accepted
date: 2026-11-13
tags:
  - configuration
  - language-neutral
decided_by: Product owner (#349)
issues:
  - https://github.com/maddevsio/i247/issues/349
  - https://github.com/maddevsio/i247/issues/364
  - https://github.com/maddevsio/i247/issues/734
supersedes: []
superseded_by: null
---

## Context

- Issue #349 separates reviewed factory structure from operational capacity adjustments for local and cloud installations.
- The owner chose selectable GitHub-variable and file stores and explicitly deferred change history.

## Decision

- Structure — roles, models, workflows, schemas, verification thresholds and driver selection stay in git; live default is `i247.yaml`.
- Operational keys — schema metadata marks `ci.runners`, `ci.precedence`, `delivery.strategy` and `delivery.batch.max`.
- Delivery operating policy — `delivery.strategy` selects serial or batch composition; `delivery.batch.max` bounds a batch.
- Store authority — either delivery key may change through the store without a PR or delivery cycle.
- Protocol boundary — freshness, the sole-delivery guard, identity/review gates and evidence protocol remain structural.
- Provider keys — configured `capacity.throttle.providers.<provider>.spendCredits` and `.windows` are operational.
- GitHub keys — configured `capacity.throttle.github.core.thresholds` and `.graphql.thresholds` are operational.
- Arrays — windows/thresholds replace as a unit; threshold rows include narrow-strategy `maxImplementers` and retain all schema constraints.
- Contract — a driver reads a project-relative key/value mapping and writes one validated key; tracked values supply missing keys.
- Unset — `config unset` removes one operational override via variable deletion or atomic file rewrite; absent overrides are no-ops.
- Validation — unknown operational keys and invalid effective config refuse before writes; each invocation reads current policy.
- File driver — atomically rename a private temporary YAML mapping outside git.
- GitHub driver — read paginated Actions variables through the shared metered transport; create/update one `I247_` variable per key.
- Names — uppercase the full dotted key, replacing punctuation with underscores; the live i247 config selects GitHub variables.
- Authority — trusted coordinator/supervisor startup identity and released code authorize `config set` and `config unset`; payloads cannot select identity.
- Sources — `config show` reports each effective operational value with its tracked or driver source.
- History — keep no history, log comments or service issue for now, by explicit owner decision.
- References — use the illustrative example and on-demand schema view; reference rendering never reads live operational stores.

## Why

- Capacity and delivery-composition controls change in seconds without weakening reviewed delivery/verification policy.
- Operating policy stays distinct from protocol: changing strategy or cap never edits freshness, guards, identity or review evidence rules.
- A selected driver supports local and cloud installations through one validation boundary.
- Whole-array validation preserves threshold ordering and recovery/strategy relationships.

## Consequences

- Permissions — GitHub-variable access needs repository variable permissions; failed reads refuse instead of inventing effective state.
- Serialization — operators serialize changes to one store; atomic file replacement prevents partial YAML but does not provide distributed transactions.
- Retry — uncertain GitHub writes require observation and an explicit same-command retry; exactly-once execution is not claimed.
- Cutover — the coordinator performs live-path cutover and a harmless GitHub-variable change/revert after merge.
- Isolation — branch code does not change live settings; [operator guide](../../operational-config.md) documents commands and mapping.

- language-neutral — Go: preserve this decision and its observable contract in Go; replace language-specific internals as needed.

## Bounded revision reporting (#734)

- First slice — `delivery.strategy` reuses the loader, stores, invocation snapshots,
  delivery selector/policy rendering and existing queued configured coordinator route.
- Compatibility — direct set/unset and next-load adoption remain; apply adds no activation gate.
- Evidence — one safe current revision/projection, pending recipients and latest
  queue-consumed revision in selected-project local state; no change/action/candidate
  history or alternate desired-config store. The existing no-history decision remains.
- Baseline — old effective comes from observed queue adoption, otherwise unknown;
  report readiness, queued notification and actual consumption separately. All
  presentations share one safe report; arbitrary/secret old and new values are excluded.
- Recovery — persist pending sends before transport, retry uncertain recipients with
  the same revision, and restate current revision at relevant context injection.
  Queued delivery never proves consumer adoption; exactly-once delivery is not claimed.
- Lifecycle — preserve active snapshots; scheduler restart is diagnostic only with
  old unknown absent evidence. No scheduler instrumentation, automatic restart or
  STEER; manual agent STEER remains allowed. No generic registry, event bus or rollout.
- Portability — resolve roles, session and command from selected topology/config;
  local receipts do not certify other hosts. Natural factory acceptance follows delivery.
