---
id: "tool-enforced-structure"
title: "Enforce structure with tools rather than prose"
status: "accepted"
date: "2026-11-13"
tags: ["structure", "verification", implementation-bound]
decided_by: "product owner"
issues: ["https://github.com/maddevsio/i247/issues/167", "https://github.com/maddevsio/i247/issues/273", "https://github.com/maddevsio/i247/issues/291", "https://github.com/maddevsio/i247/issues/316"]
supersedes: []
superseded_by: null
---

## Context

- Existing gates did not prevent structure degradation (#167).
- #273 introduced aggregate health and complexity floors.
- Removing the #316 importer reduced absolute complex lines but lowered relative scores.

## Decision

- Owner decision, 2026-11-13 (#316) — ratchet four absolute raw counts.
- Counts — clone count, cloned lines, dead-code finding count and dead-code lines.
- Each ceiling — may only decrease or stay equal against the candidate's main ancestor.
- Scores, shares and percentages — informational only; never enforce them.
- Complexity — keep reporting its score and files with CX > 50; do not require `denseFiles` reasons.
- First PR breaking a defect gate — fixes it in that PR; no exceptions, debt or relaxed ceilings.
- Initial ceilings from main `40172ec` — 0 clones, 0 cloned lines, 0 dead-code findings, 0 dead-code lines.
- Entry roots — declare only actual Make/npm/CI launcher files; preserve all finding categories and entry-export checks.
- Structure — retain ESLint limits and the separate zero-duplicate and zero-dead-code repository gates.
- Internal processes — prefer built-in tool capabilities and simple one-off procedures. Avoid permanent mechanisms for hypothetical cases or metric precision without practical benefit: use a one-off script for a single installation transfer, or a native JSCPD filter instead of a custom parser. Existing thresholds and state, STOP and authority safeguards still apply.
- Prose SOLID/DRY/KISS instructions — do not treat as enforcement.

## Why

- Prose instructions get compacted away during long tasks (#291).
- Relative and smoothed metrics can regress when code is deleted despite no added defects (#316).

## Consequences

- Gates — keep executable and test-covered; missing raw reports or history fail closed.
- Raw defect ceilings — store in `contracts/health-baseline.json`; tighten each independently.
- Historical aggregate contracts — permit initial introduction of the four new count ceilings.

- implementation-bound (TS/Node) — Go: replace ESLint/JSCPD/dead-code scanners with Go equivalents retaining absolute defect gates.
