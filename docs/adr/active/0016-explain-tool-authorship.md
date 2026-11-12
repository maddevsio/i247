---
id: "0016"
title: "Explain what tools and agents each write"
status: "accepted"
date: "2026-11-12"
tags: ["cli", "roles"]
decided_by: "product owner"
issues: ["https://github.com/maddevsio/project-24-7/issues/267"]
supersedes: []
superseded_by: null
---

## Context

- Review/acceptance comments duplicated their headers because the publisher generated the header and agents also supplied it in NOTES.
- #267 records the missing guidance.

## Decision

- Tool guidance — explain generated header/marker and agent body-only NOTES.
- Input — do not silently strip or rewrite NOTES.

## Why

- The duplicate headers came from agents not knowing the publisher contract.
- Explaining ownership corrects that cause; stripping NOTES hides the contract and was explicitly excluded in #267.

## Consequences

- Existing input/comments — preserve.
- Guidance — consistently state tool and agent authorship.
