# Direct GitHub CI evidence

## Why

Watcher silence, PR mergeability and empty check rollups cannot verify a candidate.
Operators need a bounded direct observation with explicit revision identity.

## What Changes

- Configure one GitHub repository/workflow and nonempty required job names.
- Add `make ci-status SHA=full-sha [RUN=id]` with structured terminal evidence.
- Distinguish exact head from explicitly selected PR merge identity and fail closed.
- Preserve source, full SHA, attempt, run/job IDs and timestamps.

## Capabilities

### Modified Capabilities

- `factory`: direct authenticated CI observation, independent of T3 watchers.

## Impact

Small CLI/Make/config adapter with deterministic negative cases. No production
state writes, scheduler, polling, daemon, external execution or merge capability.
