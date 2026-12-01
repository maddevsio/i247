---
id: t3-owns-workflow-orchestration
title: T3 owns workflow orchestration
status: accepted
date: "2026-11-25"
tags: [implementation-bound, t3]
decided_by: Product owner direction in the architecture specification
issues: ["https://github.com/maddevsio/i247/issues/439"]
supersedes: []
superseded_by: null
---

## Context

- The [declarative model](declarative-workflow-model.md) describes task stages in project YAML.
- T3 provides durable TypeScript workflows with checkpointed steps, agent calls and waits.

## Decision

- Startup — The owner runs `i247 start` after setup and diagnostics. A stable key identifies each management generation.
- Restart policy — See [STOP before runtime update](stop-before-runtime-update.md) for how generation keys are selected.
- Execution — T3 runs the shipped TypeScript workflows and launches roles with `T3.agent()`. Config selects the workflows and their parameters.
- Step behavior — follow [T3 workflow execution and recovery](t3-workflow-execution-and-recovery.md).
- Admission — i247 verifies scope, assignment, STOP, independent decisions and exact-candidate CI at the operation boundary.
- Data — GitHub supplies issue, PR, CI and merge facts. SQLite stores ownership, outstanding obligations and links to runs.
- Guidance — Status and next actions use GitHub and SQLite facts with progress and wait reasons from T3.

## Why

- Sequencing, waits and resumption live in the runtime that executes the steps.
- The same i247 admission applies to direct calls and calls from workflows.

## Consequences

- Launch — Workflow role calls replace the launch restriction in [T3 CLI message delivery](allow-t3-cli-message-delivery.md) for the new installation.
- Messaging — Existing-thread delivery and the [T3 responsibility split](complement-t3-code.md) continue.
- Cutover — Record reciprocal supersession once TypeScript workflows replace the YAML graph consumers.
- Evidence — Verify clean startup and one approved issue through exact-SHA CI and independent acceptance.
- Implementation — i247 and its workflow scenarios use TypeScript. T3 runs the scenarios.
