---
id: "long-commands-report-progress"
title: "Long commands report progress"
status: "accepted"
date: "2026-11-13"
tags: ["cli", "verification"]
decided_by: "product owner"
issues: ["https://github.com/maddevsio/project-24-7/issues/304"]
supersedes: []
superseded_by: null
---

## Context

- The owner requires visible progress for all long commands (#304, 2026-11-13).
- The shared reporter from #303 provides invocation-scoped stderr phases and wait heartbeats.

## Decision

- Long commands — every long command reports its phase and elapsed time; silence during long work is not acceptable.
- Wait metadata — waits report their public blocker, known owner and age, with a ten-second heartbeat.
- Output — commands preserve stdout and JSON results; `--quiet` suppresses progress for scripts.

## Why

- Agents and the owner need to distinguish active work from waits on locks, receipts, GitHub, CI and npm.
- A shared reporter keeps phase timing and failure cleanup consistent across commands.

## Consequences

- Blocking boundaries — synchronous waits explicitly service heartbeats; npm runs with an asynchronous heartbeat-owning child.
- Refusals — writer conflicts and unfinished receipts retain their existing refusal and explicit retry semantics.
- Privacy — unknown owner observations remain unknown; progress must never expose credentials or raw subprocess errors.
