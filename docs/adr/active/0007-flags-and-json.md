---
id: "0007"
title: "Flags and JSON input with text and JSON output"
status: "accepted"
date: "2026-11-12"
tags: ["cli"]
decided_by: "product owner"
issues: ["https://github.com/maddevsio/project-24-7/issues/287", "https://github.com/maddevsio/project-24-7/issues/291"]
supersedes: []
superseded_by: null
---

## Context

- After the CLI cutover, structured writes still need free text/files/flags.
- Agents construct schema-validated JSON more reliably, according to #287.

## Decision

- Input — support flags and whole-request JSON file/stdin via one Zod schema.
- Help/schema — generate from that schema.
- Output formats — retain text and JSON.

## Why

- Removing flags was excluded: flags remain convenient for reads, while JSON helps structured writes.
- Separate validation paths would undermine the required equivalence.
- The two-output-format seed is specified in #291; further rationale for that choice is unknown in the linked issue bodies/comments.

## Consequences

- Implementation — follow #286 in #287.
- Equivalent requests — produce equivalent results.
- Invalid input — return concise refusals.
