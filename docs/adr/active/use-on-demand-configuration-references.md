---
id: "use-on-demand-configuration-references"
title: Use on-demand configuration references
status: accepted
date: 2026-11-13
tags:
  - verification
  - configuration
  - language-neutral
decided_by: product owner
issues:
  - https://github.com/maddevsio/i247/issues/358
supersedes: []
superseded_by: null
---

## Context

- Committed generated documents duplicate code and cause unrelated PR freshness failures (#358).
- The owner replaced the generate-on-merge plan with direct sources and an on-demand compact schema view.

## Decision

- Generated documents — delete all committed reference pages, generators, Make target and comparison test.
- Delivery — perform no reference generation or publication.
- Commands — use `i247 <verb> --help` / `--schema`.
- Configuration — render `i247 config reference` from the live schema as text, Markdown or HTML; never dump raw JSON Schema.
- Rows — show every key, type, default, operational flag and one-line schema description.
- Sources — link the commented example, config schema, config show and workflow source.

## Why

- Current code and schema metadata already own the configuration contract.
- On-demand rendering cannot create stale committed copies or reference-only delivery commits.

## Consequences

- Operational values — observe through config show; reference rendering never reads live stores.
- HTML — reuse shared escaping, tables and saved-view helpers.
- Verification — cover key enumeration, rendering, side-effect boundaries and CLI validation.

- language-neutral — Go: preserve this decision and its observable contract in Go; replace language-specific internals as needed.
