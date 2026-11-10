# Task-aware bootstrap and bounded production diagnostics

## Why

Scope update: this change finishes only the inflight SQLite legacy interface.
The new pilot uses GitHub as sole durable production truth, with no mass migration
or dual authority. Its single owner owns task/status, issue/PR projection and
templates. This delivery is not pilot readiness.

A role bootstrap alone needs manual state reads, repeated compilation and long
CLI calls to recover a task objective and its current owner.

## What Changes

- Add optional TASK/ASSIGNMENT plus DB selectors to the existing read-only bootstrap.
- Add bounded status/next snapshots without audit history or production writes.
- Separate supervisor/reportTo from the existing delivery decision owner.
- Reuse current runtime outputs and rebuild stale or missing compiled modules.

## Capabilities

### Modified Capabilities

- `factory`: task-aware startup and bounded production diagnostics.

## Impact

A small SQLite read snapshot, CLI/Make entries, configuration, tests and docs.
No new identity grant, engine transition rules, scheduler or agent loop.
