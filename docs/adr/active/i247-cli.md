---
id: "i247-cli"
title: "i247 CLI with repository Make targets"
status: "accepted"
date: "2026-11-12"
tags: ["cli", language-neutral]
decided_by: "product owner"
issues: ["https://github.com/maddevsio/i247/issues/286"]
supersedes: []
superseded_by: null
---

## Context

- Make wrappers — duplicated argument mapping with the TypeScript CLI.
- Reported failures — cwd changes, Make versions, free-text escaping and identity-origin checks.
- Process calls — already ran in TypeScript without a shell.

## Decision

- CLI name — i247 (from «Изделие 247»).
- Factory interface — expose bin/i247 after #167.
- Invocation — use i247 <verb> --flag value.
- Make targets — retain check, setup and CI entry points.
- Factory Make wrappers — remove in one cutover.

## Why

- CLI name — i247 comes from «Изделие 247» (owner, 2026-11-12).
- Make interface friction — remove the layer that caused the listed failures (#286).
- System interaction — retain the existing TypeScript process boundary (#286).

## Consequences

- Cutover — implement and document in #286.
- Trust boundary — retain runtime/clean-main requirements.
- Target verification — retain make check.

- language-neutral — Go: preserve this decision and its observable contract in Go; replace language-specific internals as needed.
