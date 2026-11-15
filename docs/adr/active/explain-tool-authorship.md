---
id: "explain-tool-authorship"
title: "Explain what tools and agents each write"
status: "accepted"
date: "2026-11-12"
tags: ["cli", "roles", language-neutral]
decided_by: "product owner"
issues: ["https://github.com/maddevsio/i247/issues/267"]
supersedes: []
superseded_by: null
---

## Context

- Publisher — generated the decision header.
- Agents — also supplied the header in NOTES.
- Guidance — did not explain that split (#267).

## Decision

- Tool guidance — explain generated header/marker and agent body-only NOTES.
- Input — do not silently strip or rewrite NOTES.

## Why

- Missing authorship guidance caused duplicated headers (#267).

## Consequences

- Existing input/comments — preserve.
- Guidance — consistently state tool and agent authorship.

- language-neutral — Go: preserve this decision and its observable contract in Go; replace language-specific internals as needed.
