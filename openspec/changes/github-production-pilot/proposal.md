# GitHub production pilot

## Why
Issue #8 explicitly replaces the proposed SQLite import for this pilot. The current MAIN body, including AC-16–20, is authoritative; historical assignment comment 6776959867 named github-pilot-worker, cycle 1, and does not direct resuming that stopped worker. Requirements reconciliation preserves older snapshots.

## What Changes
- Deliver read-only PR readiness rendering and an explicit managed-section publisher first.
- Keep canonical facts on GitHub; version configuration/templates in git, never store pilot production records in SQLite or a replacement JSON database.
- Follow with bounded GitHub lifecycle, issue status, configured role routing and independently observed live recovery acceptance in separate phases.

## Impact
Existing SQLite work remains untouched. PR #7/task08 and PR #10/task05 retain their owners and authority. They are finishing references, not required dependencies for the renderer. Closed PR #9 is optional reference only. No Fleet actions, scheduler, model selection or new UI.
