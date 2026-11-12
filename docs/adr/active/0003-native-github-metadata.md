---
id: "0003"
title: "Native GitHub task metadata"
status: "accepted"
date: "2026-11-12"
tags: ["github", "configuration"]
decided_by: "product owner"
issues: ["https://github.com/maddevsio/project-24-7/issues/281"]
supersedes: []
superseded_by: null
---

## Context

- The factory hand-parses and rewrites relation tables and priority/kind labels.
- Native sub-issues, dependencies, types and organization fields were verified available on 2026-11-12.

## Decision

- Native data — use GitHub parent, dependencies, Priority field and issue type.
- Retained state — keep policy ranks/switches, workflow labels and guarded metadata.

## Why

- The owner explicitly wants less description metadata and simpler code.
- Continuing the custom table/priority-label representation duplicates GitHub's native model.
- The design comment retains workflow labels because they express admission/ownership or PR evidence, rather than priority, kind or hierarchy.

## Consequences

- Implementation/migration — track separately in #281.
- Org fields — leave administration to organization admins.
- Live migration — require approved dry-run/apply and preserve authority/readback.
