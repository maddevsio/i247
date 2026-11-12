# Architecture

The [ADR catalog](adr/README.md) records accepted decisions and their reasons;
acceptance of a decision does not imply its implementation has shipped.

GitHub issue bodies hold versioned assignments, requirements, progress and
independent decisions. Native PRs, reviews and CI supply observed facts.
T3 owns conversations, execution and schedules.

`finding.ts` validates factory findings and publishes counted occurrence comments.
`finding-template.ts` owns their header and evidence structure;
`findings-projection.ts` supplies a separate read-only board block and conservative
closing suggestions. `finding-authority.ts` shares the trusted issue-publication boundary.

`task-new.ts` validates localized task sections and references before issue creation;
its dry run performs no GitHub writes.

`cli.ts` dispatches commands; Make runs TypeScript through pinned tsx.
`command-catalog.ts` supplies help and role bootstrap. `config.ts` validates
projects, roles and profiles; `authorization.ts` checks trusted startup identity.
`delivery-branch.ts` deletes and verifies remote PR heads through the GitHub API;
`task-cleanup.ts` removes only the caller's bound linked worktree and branch
after verified delivery. `task-checkout.ts` persists owner-bound checkouts and
retryable removal plans in the git common directory before cleanup side effects.
`decisions.ts` normalizes configured purposes and legacy role selectors, validates
product evidence and aggregates assigned decisions for delivery. `decide` selects
the purpose from trusted caller role; `review` is its review-purpose alias.
`command-help` uses the same Zod schemas as execution.

`github-body.ts` defines managed data. `github-update.ts` guards writes and
readback by role, ownership, version, requirements, candidate and work cycle.
Rendered tables are projections. Pending writes use explicit same-request retries;
GitHub operations are not transactional. Independent decisions require their own actors.

`verification.ts` runs configured Make targets on a clean exact revision.
`capacity.ts` selects built-in subscription collectors or an optional external JSON command.
`capacity-codex.ts` reads local app-server limits; `capacity-claude.ts` reads OAuth usage.
`capacity-opencode.ts` reads Go usage from the active credential; `capacity-kimi.ts`
normalizes current and legacy Kimi usage. `capacity-io.ts` bounds credential reads
and fixed-endpoint HTTPS. `capacity-history.ts` saves sanitized successful
observations and exposes last-known windows on transient failures for the same
provider/credential binding. Missing observations stay unknown; credentials are
never written or cached.
Tests control process, filesystem and clock boundaries, including lifecycle,
restart, ownership and invalid transitions. See [quality rules](../AGENTS.md).

`deliver-queue.ts` selects published approved issues by configured priority labels
and approval age, then re-observes each candidate before guarded delivery. It reports
per-item blockers and retry input without replacing specialist evidence. Current-base
exact-head green candidates use the canonical delivery publisher. `queue-merge.ts`
prepares clean two-parent Git objects, retains an immutable bound plan before its
exact-lease push, and observes the remote head on retry. It never changes a checkout.
The queue re-observes readiness after preparation. `queue-ci.ts` retains one dispatch
intent before an external CI request, observes uncertain execution without repeating
it, and uses the shared CI waiter with configured queue limits and a pinned run.
Its current-head observation is passed through canonical readiness publication and
delivery so the same operation does not rediscover CI for every publication check.

`command-progress.ts` provides invocation-scoped progress on stderr without
changing command results. `withPhaseProgress(command, action, options)` accepts
synchronous or async actions and injectable monotonic clock, counters and sink.
`commandPhase(name)` starts a phase and closes its predecessor;
`commandPhaseEnd()` closes explicitly. `commandWaiting({ what, owner?, ageMs? })`
prints public wait metadata immediately and every ten seconds; pass `null` to
resume. Phase completion, command completion and failure cancel its timer.
`commandHeartbeat()` supports polling code whose synchronous waits prevent Node
timers from firing; a timer cannot interrupt a blocking subprocess. Ages use the
caller's initial age plus the injected clock's elapsed time. Each invocation and
nested command keeps its own phases and waits. Callers must supply public
identifiers rather than credentials or raw subprocess errors. Delivery is the
current integration; further verb integration belongs to #304.
