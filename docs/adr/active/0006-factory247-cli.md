---
id: "0006"
title: "factory247 CLI with repository Make targets"
status: "accepted"
date: "2026-11-12"
tags: ["cli"]
decided_by: "product owner"
issues: ["https://github.com/maddevsio/project-24-7/issues/286"]
supersedes: []
superseded_by: null
---

## Context

- Make wrappers — duplicated argument mapping with the TypeScript CLI.
- Reported failures — cwd changes, Make versions, free-text escaping and identity-origin checks.
- Process calls — already ran in TypeScript without a shell.

## Decision

- Factory interface — expose bin/factory247 after #167.
- Make targets — retain check, setup and CI entry points.
- Factory Make wrappers — remove in one cutover.

## Why

- Make interface friction — remove the layer that caused the listed failures (#286).
- System interaction — retain the existing TypeScript process boundary (#286).

## Consequences

- Cutover — implement and document in #286.
- Trust boundary — retain runtime/clean-main requirements.
- Target verification — retain make check.
