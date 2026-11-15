---
id: "flags-and-json"
title: "Flags and JSON input with text and JSON output"
status: "accepted"
date: "2026-11-12"
tags: ["cli", language-neutral]
decided_by: "product owner"
issues: ["https://github.com/maddevsio/i247/issues/287", "https://github.com/maddevsio/i247/issues/291"]
supersedes: []
superseded_by: null
---

## Context

- CLI — i247 follows the #286 cutover.
- After the CLI cutover, structured writes still need free text/files/flags.
- Agents construct schema-validated JSON more reliably, according to #287.

## Decision

- Flags — support i247 <verb> --flag value as shorthand input.
- JSON input — support a whole i247 request from file or stdin.
- Validation — use one Zod schema per verb for both input modes.
- Help/schema — generate from that schema.
- Output formats — retain text and JSON.

## Why

- Structured writes — agents build schema-validated JSON more reliably (#287).
- Flags — retained for reads in the owner-approved interface (#287).
- stdin — files do not always fit and leave clutter in worktrees (owner, 2026-11-12).
- Two output formats — text is token-efficient for reading; JSON is for filtering (owner, 2026-11-12).

## Consequences

- Implementation — follow #286 in #287.
- Equivalent requests — produce equivalent results.
- Invalid input — return concise refusals.

- language-neutral — Go: retain one shared input schema/contract in Go, replacing Zod without changing input modes.
