# Architecture

GitHub issue bodies hold versioned assignments, requirements, progress and
independent decisions. Native PRs, reviews and CI supply observed facts.
T3 owns conversations, execution and schedules.

`cli.ts` dispatches commands; Make runs TypeScript through pinned tsx.
`command-catalog.ts` supplies help and role bootstrap. `config.ts` validates
projects, roles and profiles; `authorization.ts` checks trusted startup identity.
`command-help` uses the same Zod schemas as execution.

`github-body.ts` defines managed data. `github-update.ts` guards writes and
readback by role, ownership, version, requirements, candidate and work cycle.
Rendered tables are projections. Pending writes use explicit same-request retries;
GitHub operations are not transactional. Independent decisions require their own actors.

`verification.ts` runs configured Make targets on a clean exact revision.
`capacity.ts` reads optional observations; missing capacity stays unknown.
Tests control process, filesystem and clock boundaries, including lifecycle,
restart, ownership and invalid transitions. See [quality rules](../AGENTS.md).
