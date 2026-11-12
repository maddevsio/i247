---
id: "0004"
title: "Owned GraphQL queries and deprecation safety"
status: "accepted"
date: "2026-11-12"
tags: ["github"]
decided_by: "product owner"
issues: ["https://github.com/maddevsio/project-24-7/issues/277", "https://github.com/maddevsio/project-24-7/issues/278"]
supersedes: []
superseded_by: null
---

## Context

- Per-item REST observations are expensive.
- Bulk GraphQL reads have a separate quota, while high-level gh commands can hide selections of deprecated Projects classic fields.

## Decision

- GraphQL transport — use shared client and owned raw queries.
- Safety — bound cost/nodes, paginate, reject partial data and serialize mutations.
- Deprecations — scan actual fields and aliases against a dated inventory.
- Uncertain writes — persist intent and retry explicitly.

## Why

- REST-only bulk observation repeats requests; opaque high-level GraphQL selections can fail on removed fields.
- Request count alone understates nested connection cost.
- The #278 design keeps REST for Actions dispatch/logs/artifacts and any specifically unproven CI fact rather than assuming GraphQL parity.

## Consequences

- Transport — introduce no competing client.
- Actions facts — retain REST where parity is unproven.
- Removal dates — distinguish type-specific rules.
