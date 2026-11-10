# Scoped delegated delivery authority

## Why

The user explicitly delegated product ownership of the unfinished prototype to
root. An unconditional request for a human merge decision stalls authorized
work and misrepresents who is accepting it.

## What Changes

- Add optional project-scoped delegated decision-owner configuration.
- Emit owner/scope and narrow exact-task, exact-revision delivery policy at startup.
- Route questions and acceptance to that owner and preserve the mandate on resume.
- Keep independent specialists, real quality gates and guarded feature-PR merges.
- Permit sample acceptance-to-implementation rework through an existing configured transition.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `factory`: scoped delivery decision routing in standard bootstrap.

## Impact

Small configuration and instruction changes only. No universal policy engine,
runtime merge executor, scheduler or new external integration.
