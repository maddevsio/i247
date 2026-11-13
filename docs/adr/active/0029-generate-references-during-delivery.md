---
id: "0029"
title: Generate references during delivery
status: accepted
date: 2026-11-13
tags:
  - verification
  - ci
decided_by: product owner
issues:
  - https://github.com/maddevsio/i247/issues/358
supersedes: []
superseded_by: null
---

## Context

- References changed across unrelated PRs and caused repeated base-merge CI failures (#358).
- The owner decided to generate references on merge to main.

## Decision

- Command catalog and import map — remove files and generators; use `i247 <verb> --help` / `--schema`.
- Retained references — generate configuration and workflow on main inside `deliver`, after merge and before issue closure.
- PR checks — prove generation succeeds without comparing committed copies.
- Publication — persist the generated commit before a leased push; explicit retries observe remote ancestry first.

## Why

- CLI schemas already own command details.
- Human references belong to the delivered main revision.
- Saved objects, leases and readback permit recovery without claiming exactly-once execution.

## Consequences

- Failure — stop delivery after merge; inspect the retained plan and retry the same command.
- Isolation — retain a checkout and plan under the Git common directory.
- Advanced base — reconcile an unpublished saved commit manually; never overwrite unrelated commits.
- Live verification — coordinator verifies AC-02 after merging this implementation.
