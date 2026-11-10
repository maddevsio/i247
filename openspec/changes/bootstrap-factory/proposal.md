# Bootstrap the configurable factory

## Why

T3 already supplies agent execution and independent conversations. We need a
small shared service that makes roles, project pointers and production state
explicit, so agents advance work through tools rather than rediscover process
rules in large Markdown libraries.

## What Changes

- Add configuration for projects, profiles, roles, process stages and topology.
- Persist tasks, assignments, thread bindings, evidence and history in SQLite.
- Expose role-bound MCP stdio tools and a runnable CLI lifecycle demonstration.
- Enforce ownership, legal transitions and revision-bound verification in code.
- Add intake and capacity boundaries without selecting external providers.
- Make tests, full coverage, zero duplication and zero dead code mandatory.

## Capabilities

### New Capabilities

- `factory`: configured, durable and verifiable agent production on top of T3.

### Modified Capabilities

None.

## Impact

New private TypeScript repository. T3 remains the session and model runtime.
OpenSpec records development criteria; external task-source selection is out of
scope. No production service, credential store or automatic merge is introduced.
