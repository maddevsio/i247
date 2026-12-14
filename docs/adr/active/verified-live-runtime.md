---
id: "verified-live-runtime"
title: "Verified live runtime and explicit activation"
status: "accepted"
date: "2026-11-13"
tags: ["configuration", "verification", language-neutral]
decided_by: "product owner"
issues: ["https://github.com/maddevsio/i247/issues/133", "https://github.com/maddevsio/i247/issues/294", "https://github.com/maddevsio/i247/issues/288"]
supersedes: []
superseded_by: null
---

## Context

- Issue #133 records a dependency installation disrupting live coordinators sharing the development checkout.
- The runtime guide and worker protocol record isolated releases and a verified clean-primary publication exception.

## Decision

- Live writes — use the verified runtime; permit the clean primary only at its observed origin default-branch revision.
- Development branches — test writes against isolated configured fixtures, never live issues.
- Updates — explicitly install a resolved revision into a separate release with its own locked dependencies.
- Activation — switch current atomically after candidate conformance and read-only smoke pass; retain the previous release for rollback.
- Client updates — resolve a stable version or full source SHA to a published package, or build an explicitly pinned source commit.
- Client activation — verify the published tag, manifest and digest. Check the selected launcher's source SHA and local configuration before switching.
- Automatic updates — do not update on merge.

## Why

- Shared development dependencies broke live coordination (#133).
- Runtime isolation and verified activation prevent a failed candidate from replacing the current release.

## Consequences

- Implementation — retain smoke selectors, isolation, comparison and journal recovery in the runtime reference.
- Worker checkouts — use the supported CHECKOUT selector when invoking trusted code elsewhere.
- Recovery — retain explicit rollback and retry instructions; do not promise exactly-once external execution.

- language-neutral — Go: preserve this decision and its observable contract in Go; replace language-specific internals as needed.
