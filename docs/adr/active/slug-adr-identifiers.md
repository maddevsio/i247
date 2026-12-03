---
id: "slug-adr-identifiers"
title: "Slug ADR identifiers"
status: accepted
date: "2026-11-13"
tags: [cli, language-neutral]
decided_by: "Owner through issue #380"
issues: ["https://github.com/maddevsio/i247/issues/380"]
supersedes: []
superseded_by: null
---

## Context

- Sequential identifiers and a committed generated list caused collisions between parallel `ADR` additions (#380).

## Decision

- Identity — derive a unique lowercase slug from the title and use it as the id and filename.
- Creation — refuse existing slugs across active and archived decisions.
- Listing — serve the list on demand with `i247 adr list`; keep only static rules in the ADR README.
- Migration — retain existing decision content while renaming files, ids and references.

## Why

- Independent additions touch only their own files and do not reserve or renumber a shared sequence.

## Consequences

- References — update links and reciprocal supersession metadata when renaming a decision.
- Validation — reject duplicate ids, invalid filenames and unknown decision references.

- language-neutral — Go: preserve this decision and its observable contract in Go; replace language-specific internals as needed.
