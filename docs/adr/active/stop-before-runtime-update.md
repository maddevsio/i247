---
id: stop-before-runtime-update
title: Stop before runtime update
status: accepted
date: "2026-12-01"
tags: [implementation-bound, t3, configuration]
decided_by: Product owner direction in issue 954
issues: ["https://github.com/maddevsio/i247/issues/954"]
supersedes: []
superseded_by: null
---

## Context

- The original management launch bound an installation to one T3 operation key.
- STOP could refuse the write that saved an active task's result.

## Decision

- Admission — The operator runs `i247 stop`. i247 persists STOP before the coordinator can admit more work.
- Implementation — Save the verified PR and full head before stopping.
- CI — Save the selected run and exact revision.
- Independent decisions — Save review and acceptance results and publication receipts.
- Delivery — Save merge progress and report any specific blocker.
- Quiescence — Management and its children stop at their next recoverable checkpoints. Update first verifies that all work has stopped.
- Stop or update failures — Keep admission suspended and report the blocker if work cannot stop safely or update fails.
- Task recovery — Follow [T3 workflow execution and recovery](t3-workflow-execution-and-recovery.md).
- Activation — Run `i247 update` with the verification and rollback guarantees in [Verified live runtime](verified-live-runtime.md).
- Startup and restart — Use one stable launch key per management generation. Retrying `i247 start` for that generation refers to the same run.
- Resume — Restore saved tasks and the READY queue for the same installation. Clear STOP after recording the replacement launch.
- Execution — [T3 owns workflow orchestration](t3-owns-workflow-orchestration.md), including role calls. i247 verifies permissions, scope and evidence.
- Evidence — GitHub supplies issue, PR, CI and merge facts. SQLite stores ownership and outstanding obligations. T3 retains workflow receipts.

## Why

- Checkpointing before activation gives the next management run the state it needs to continue and avoids handoffs between live management runs.
- A failed stop or update leaves the saved state available for retry.

## Consequences

- Checkpoints — Preserve completed work and its evidence across management generations.
- Operator flow — Keep the operator commands sequential and use existing durable task and workflow state.
- Evidence — Verify STOP, checkpoint, quiescence, update and resume in an isolated T3 run.
