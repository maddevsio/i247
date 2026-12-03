---
id: "graphql-rules"
title: "Owned GraphQL queries and deprecation safety"
status: "accepted"
date: "2026-11-12"
tags: ["github", language-neutral]
decided_by: "product owner"
issues: ["https://github.com/maddevsio/i247/issues/277", "https://github.com/maddevsio/i247/issues/278"]
supersedes: []
superseded_by: null
---

## Context

- Per-item REST observations are expensive.
- Bulk GraphQL reads have a separate quota, while high-level gh commands can hide selections of deprecated Projects classic fields.

## Decision

- GraphQL transport — use shared client and owned raw queries.
- Query cost/nodes — enforce bounds.
- Connections — paginate completely.
- Partial data — reject.
- Mutations — serialize.
- Deprecations — scan actual fields and aliases against a dated inventory.
- Uncertain writes — persist intent and retry explicitly.

## Why

- Per-item REST reads — repeated observations cost many calls (#278).
- Hidden gh selections — deprecated Projects classic fields caused failures (#278).
- Nested GraphQL connections — request count alone does not measure cost (#278).

## Consequences

- Transport — introduce no competing client.
- Actions facts — retain REST where parity is unproven.
- Removal dates — distinguish type-specific rules.

- language-neutral — Go: preserve this decision and its observable contract in Go; replace language-specific internals as needed.
