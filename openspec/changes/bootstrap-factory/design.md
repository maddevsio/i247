# Design

## Context

The user wants a small configurable service around T3. A lightweight coordinator
observes production, while independent specialists do substantive work and can
talk directly to the user. External task intake is deliberately undecided.

## Goals / Non-Goals

Goals: real MCP tools, durable state, explicit role authority, configurable
project/process topology, bounded context, verifiable readiness, strict gates.

Non-goals: replacing T3's scheduler or agent loop, selecting a task tracker,
building a UI, manufacturing quota data or deploying autonomous operations.

## Decisions

Use TypeScript on Node >=22.13 and conservative built-in SQLite APIs. Use
structured YAML config and a transactional domain service behind role-scoped MCP
tools. Bind actor identity at server startup. Represent T3 execution with durable
launch intents and explicit top-level thread bindings unless a genuine supported
adapter is implemented. Store evidence against exact task revisions, with
independent reviewers. Keep ports for later intake and capacity adapters.

## Risks / Trade-offs

SQLite is experimental on Node 22, so minimum-version tests must avoid newer
APIs. Local role binding does not sandbox an external shell. Durable intents do
not guarantee exactly-once external effects; reconciling thread bindings is an
explicit step. Full coverage is a necessary gate, not proof of domain quality.

## Migration Plan

This is a new repository. Bootstrap requirements first, implement on a feature
branch, pass the complete check, perform independent acceptance and open a PR.

## Open Questions

The task source, real quota provider, production deployment and broader process
catalog are deferred to later changes.
