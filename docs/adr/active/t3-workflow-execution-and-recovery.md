---
id: t3-workflow-execution-and-recovery
title: T3 workflow execution and recovery
status: accepted
date: "2026-12-01"
tags: [implementation-bound, t3]
decided_by: Product owner direction after the live workflow trial
issues: ["https://github.com/maddevsio/i247/issues/925"]
supersedes: []
superseded_by: null
---

## Context

- Blocking steps delay the T3 IDE and other runs on the same event loop.
- During the live queue trial, candidate registration retried the same invalid output and held a slot until operator intervention.

## Decision

- Event loop — Use async I/O and waits. Keep synchronous work bounded. Run blocking commands, heavy queries and computation outside the workflow process.
- Operation bounds — Set timeouts for external operations and propagate cancellation.
- Transient errors — Retry with increasing backoff and a generous, finite error budget. Honor provider delays and operation-specific limits.
- Invalid output — Ask the current worker for a specific correction.
- Blocked task — Preserve progress, record the blocker and owner, and release the slot when recovery is exhausted or an owner decision is needed.
- Queue — Continue independent work. Halt admission on operator STOP or when invalid shared state makes further work unsafe.
- External writes — Retain intent and stable operation identity. Read authoritative state before retrying. Reuse a confirmed result.
- Retry authority — Follow the owning operation's rules while the outcome remains uncertain.
- Checkpoints — Follow [STOP before runtime update](stop-before-runtime-update.md) and preserve the candidate, CI run, decisions and delivery progress.
- Evidence identity — Keep evidence bound to its head, base and tested revision, including across management generations.
- Role inputs — Provide the change, owner, relevant observations and expected next action. Record the outcome and evidence references.

## Why

- One failing task should leave the IDE responsive and allow healthy tasks to progress.
- Durable evidence lets repeated steps recover without duplicating external effects.

## Consequences

- Responsiveness — A long external operation leaves T3 responsive while another workflow progresses.
- Recovery — An invalid result is corrected or releases its slot with a recorded blocker. Another READY task reaches merge without manual resume.
- Merge readback — A lost merge response is reconciled from GitHub before any retry.
- Restart — STOP during CI or batch delivery resumes from the saved checkpoint. A reworked head uses its own evidence.
- Journal — Keep recurring observations bounded and retain references needed to reconstruct decisions.
