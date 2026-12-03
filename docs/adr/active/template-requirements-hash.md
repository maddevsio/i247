---
id: "template-requirements-hash"
title: "Bind decisions to template requirement sections"
status: accepted
date: "2026-11-13"
tags: [github, verification, language-neutral]
decided_by: "product owner (#339)"
issues: ["https://github.com/maddevsio/i247/issues/339"]
supersedes: []
superseded_by: null
---

## Context

- The requirements hash binds results and independent decisions to the requirement version they verified.
- The missed template heading allowed operational body edits to invalidate current evidence (#339).

## Decision

- Sections — Hash only Problem / goal, In scope, Out of scope and Acceptance criteria, in body order.
- Text — Keep original section text, nested headings, comments and fenced examples; join sections with two newlines.
- Boundaries — Discard trailing whitespace at section boundaries and managed metadata/execution blocks.
- Exclusions — Ignore surrounding text and other top-level sections; refuse duplicate or incomplete template sections.
- Legacy — Issues without the template goal heading retain legacy extraction.
- Comparison — Re-extract the validated stored snapshot and current body when reading supported metadata.
- Compatibility — Only byte-identical extracted text permits upgrading requirements and matching result/decision hashes in memory.
- Identity — Keep other hashes, identities, receipts, revisions, cycles and historical evidence unchanged.
- Persistence — Reads never write; the next supported writer persists the upgrade. Never upgrade a newer metadata schema.
- Edits — Changed extracted text retains the old hash and existing owner reconciliation/invalidation rules.

## Why

- Exact extracted text is the compatibility proof; operational metadata cannot authorize carrying a changed requirement.

## Consequences

- Operational edits — Operational edits cannot reset evidence for unchanged template requirements.
- Requirement edits — Real requirement edits still require owner reconciliation and fresh evidence.
- Live validation — After verified runtime deployment, the coordinator runs task-status on every open task before live writes.
- Isolation — That live check must show no unexpected new requirements-changed states; branch code never upgrades live issues.

- language-neutral — Go: preserve this decision and its observable contract in Go; replace language-specific internals as needed.
