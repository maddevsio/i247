# Current-cycle evidence and configured Make verification

## Why

Legacy in-flight work can reuse old evidence after same-revision rework.
Declared check evidence also does not prove a target-project command executed.

## What Changes

- Preserve evidence history while checking exact revision and current work cycle.
- Share a pure legacy-compatible readiness projection with read-only consumers.
- Add an allowlisted, bounded Make verifier with durable attempts and automatic results.
- Keep declared `check.record` compatibility explicit and real gate provenance honest.

## Impact

Legacy engine, configuration, CLI/Make/tools, tests and documentation. The new
pilot uses GitHub canonical facts under a separate owner; no adapter, dual store,
migration, scheduler or generalized CI framework is introduced here.
