---
id: "i247-compatible-rename"
title: "i247 rename preserves persisted identities"
status: accepted
date: "2026-11-13"
tags: [configuration, github, language-neutral]
decided_by: "product owner (#298); implementation compatibility choice"
issues: ["https://github.com/maddevsio/i247/issues/298"]
supersedes: []
superseded_by: null
---

## Context

- Product and repository become i247; existing evidence, runtime, caches and ownership must survive.
- The project id already is i247 (#210, delivered 2026-11-12).

## Decision

- Markers — retain `project-24-7:` HTML comment IDs forever, including historical assignment records; writers use the same IDs.
- URLs — accept `maddevsio/project-24-7` and `maddevsio/i247` as the same repository; other hosts, repositories and issue numbers stay distinct.
- Stored evidence — preserve original URLs; normalize discovery copies for boards, handover, priority CI and job identity.
- Local identity — retain historical namespace in checkout, writer, throttle, CI dispatch, merge-plan and native-publication keys.
- Storage — default new stores to i247; reuse an existing legacy `project-24-7` directory even when both directories exist.
- Runtime — preserve absolute release pointers and external launchers, including other projects; HARNESS_RUNTIME still overrides defaults.
- Caches — use the same existing-directory fallback; npm cloud staging is ephemeral and uses i247.
- Migration — never automatically move/merge live storage; retire legacy directories only through a separate quiescent operator migration.

## Why

- Stable format IDs avoid rewriting live evidence.
- Legacy storage fallback avoids splitting active locks and breaking another project's installed runtime.

## Consequences

- Compatibility — old strings remain only in marker IDs, storage fallback, local identity helpers, tests and historical inventory.
- Inventory — [original occurrences](../../rename-inventory.md) records every original line and its classification.
- Cutover — coordinator renames the repository and verifies live read/publish in the approved delivery window.
- Approved migrations — explicit-path plans keep their approved digest; a changed config refuses and requires operator reconciliation.
- Isolation — branch tests use controlled temporary directories and never change the installed runtime.

- language-neutral — Go: preserve this decision and its observable contract in Go; replace language-specific internals as needed.
