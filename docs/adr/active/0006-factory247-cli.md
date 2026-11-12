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

- Make wrappers duplicate CLI argument mapping and caused cwd confusion, version differences, shell/free-text escaping and explicit-identity origin
- hacks.
- System interaction already occurs in TypeScript without a shell.

## Decision

- Factory interface — expose bin/factory247 after #167.
- Make targets — retain check, setup and CI entry points.
- Factory Make wrappers — remove in one cutover.

## Why

- Keeping Make as the factory interface preserves the documented friction.
- A long-lived dual interface was rejected in #286.
- This is an interface change; it does not require changing the existing TypeScript process boundary.

## Consequences

- Cutover — implement and document in #286.
- Trust boundary — retain runtime/clean-main requirements.
- Target verification — retain make check.
