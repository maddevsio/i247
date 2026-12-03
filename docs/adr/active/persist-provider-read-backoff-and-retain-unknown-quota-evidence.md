---
id: "persist-provider-read-backoff-and-retain-unknown-quota-evidence"
title: Persist provider read backoff and retain unknown quota evidence
status: accepted
date: 2026-11-13
tags:
  - capacity
  - language-neutral
decided_by: product owner (backoff); implementer (conservative unknown policy)
issues:
  - https://github.com/maddevsio/i247/issues/330
supersedes: []
superseded_by: null
---

## Context

- Shared successful history does not suppress reads; every capacity invocation queries each native provider.
- Claude usage HTTP discarded backoff headers; the next coordinator tick therefore queried again after 429.
- OAuth polling thresholds are undocumented; public API limits do not establish an exact safe cadence here.

## Decision

- Unknown — keep failures unknown even with recent history; preserve pools, banks, timestamp and age within the existing history bound.
- Admission — persist provider/hashed-account cooldown deadlines across processes; return rate_limit_backoff before any quota request.
- HTTP — on 429 or non-success Retry-After, use the latest valid Retry-After (seconds/date) and x-ratelimit-reset (epoch seconds).
- Fallback — absent, invalid or nonpositive signals mean 60 seconds; Claude, OpenCode and Kimi use the same reader.
- Codex — app-server hides HTTP headers; quota RPC errors cool down 60 seconds, with account reads fencing identity before admission.
- GitHub — capture headers via gh --include; retain body-only output for callers that did not request headers themselves.
- GitHub admission — include rate_limit reads, bare 429 and secondary-limit envelopes in existing persisted cooldown handling.
- Retry — retain GitHub Retry-After/reset/exponential fallback; never automatically replay mutations.
- Evidence — never infer request cooldown from a consumption-window reset time or feed last-known percentages into throttle evaluation.
- Grants — read Claude reset banks only; unknown is not zero. Consumption belongs to #352.

## Why

- Recent usage cannot prove current quota; deadlines must survive CLI restarts instead of prompting repeated endpoint reads.
- Official sources: https://docs.github.com/en/graphql/overview/rate-limits-and-query-limits-for-the-graphql-api
- Claude public API guidance: https://platform.claude.com/docs/en/api/errors (does not specify OAuth usage endpoint thresholds).

## Consequences

- Storage — corrupt backoff records refuse reads; storage failure remains unknown. Cooldown may outlive an incident.
- Verification — controlled clock, process and HTTP regressions cover deadlines and identities without live provider calls.
- Concurrency — already in-flight requests may complete concurrently; no exactly-once read guarantee is claimed.

- language-neutral — Go: preserve this decision and its observable contract in Go; replace language-specific internals as needed.
