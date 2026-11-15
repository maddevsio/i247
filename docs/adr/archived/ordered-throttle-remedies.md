---
id: ordered-throttle-remedies
title: Ordered throttle remedies and explicit banked resets
status: superseded
date: 2026-11-13
tags:
  - capacity
  - language-neutral
decided_by: Product owner
issues:
  - https://github.com/maddevsio/i247/issues/352
supersedes:
  - read-only-capacity
superseded_by: notify-by-default-and-restrict-only-with-certain-capacity-evidence
---

## Context

- #352 authorizes earned banked resets and ordered throttle remedies.
- Provider observations remain read-only; explicit consumption has separate authority.

## Decision

- Actor — only trusted coordinator role/session may invoke `capacity-reset --provider codex|claude`.
- Observation — re-read fresh quota and verify account/credentials before consuming.
- Order — try `onThreshold` entries in order, ending with a restrictive fallback.
- Compatibility — legacy `spendCredits` retains visibility-only behaviour.
- Reserve — default `keepResets: 1`; default `maxPerWindow: 1`.
- Persistence — save intent and a stable request key before effects; serialize writers across projects/checkouts.
- Recovery — retain uncertain effects, retry explicitly with the saved key; never claim exactly-once external execution.
- Crossing — only fresh complete recovery rearms; reset timestamp changes preserve the crossing and active window budget.
- Replay — explicit Claude retries reuse the saved grant/request pair even when that grant is exhausted or no longer next.
- Admission — planned resets retain a restrictive cap until fresh quota recovers.
- Reporting — coordinator reports every consumption to the supervisor using the verb's one-line report.
- Secrets — never print tokens, raw responses or organisation identifiers.

## Why

- Codex evidence: installed app-server generated TS protocol, inspected without live consumption on 2026-11-13.
- Codex method: `account/rateLimitResetCredit/consume`; params `{ idempotencyKey, creditId? }`.
- Codex response: `{ outcome: "reset" | "nothingToReset" | "noCredit" | "alreadyRedeemed" }`.
- Codex retries reuse the key for one logical attempt; omitted credit ID selects the next available credit.
- Claude contract: official CLI 2.1.323 cedar-ember and T3 0.1.8; supervisor evidence in #352 comments.
- Claude POST: `/api/organizations/{org}/reset_rate_limits`; body `{ program: "cedar_ember", grant_id, request_id }`.
- Claude API is internal and unofficial. Strict validation rejects unreadable or unrecognized responses and retains fallback.
- Claude grants come from read-only usage; #330 owns quota reading/backoff. Missing counts remain unknown.
- Error observations use controlled fake process/HTTP boundaries, including refusal and rate limiting; no live consumes were made.
- Public usage documentation: https://help.openai.com/en/articles/20001498-how-resets-work-in-codex
- Claude manual redemption: https://support.claude.com/en/articles/17007452-what-is-a-limit-reset

## Consequences

- Codex — burn gifted credits first with `[credits, reset, narrow]`.
- Claude — keep five-hour thresholds and add weekly 2% with `[reset, narrow]`.
- Unknowns — missing counts, credits or unsupported responses never authorize capacity spending.
- Corruption — unreadable ledger refuses rather than authorizing a new spend.

- language-neutral — Go: preserve this decision and its observable contract in Go; replace language-specific internals as needed.
