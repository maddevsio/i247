---
id: messenger-owner-notifications
title: Messenger owner notification channels
status: accepted
date: '2026-11-15'
tags:
- roles
- configuration
- language-neutral
decided_by: Approved issue scope; implementation PRs cited below
issues:
- https://github.com/maddevsio/i247/issues/560
supersedes: []
superseded_by: null
---

## Context

- Issue #560 adds owner channels; PR #563 merged during this reconciliation.
- Evidence — [PR #563](https://github.com/maddevsio/i247/pull/563).

## Decision

- Transport — add a notification driver boundary and Telegram adapter for schedule digests, act-now alerts and explicit sends.
- Policy — gate human sends by configured human-contact policy and resolve sender tags from trusted assignments.
- Secrets — use private file/environment references.

- Event contract (069c) — A [typed envelope](../../../src/notifications/workflow-event.ts) carries identity, timestamp, source link and payload.
- Implemented events — Publish observer facts, supervisor results and confirmed task starts.
- Routing — [Select and reserve](../../../src/notifications/workflow-notification.ts) delivery per event and configured channel.
- Rendering — The [driver](../../../src/notifications/notification-driver.ts) renders each event for its channel.
- Telegram — Render a named task link and confirmed implementer thread link. A web link to the run requires a usable configured origin.

## Why

- Owner notifications need a configured delivery destination outside T3 conversations.

## Consequences

- Record — PR #563 ships this scope; post-landing live receipt remains separate evidence.
- Evidence — The Telegram transport trial and controlled rendering checks cover their respective paths.
- Deferred — Direct workflow-run navigation in T3 Mobile and a replacement for the legacy scheduled owner digest remain open.
