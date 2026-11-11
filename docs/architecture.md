# Architecture

GitHub holds canonical production facts in versioned managed issue BODY metadata.
Read-only projections observe native issues, PRs, checks and reviews using bounded
`gh api` calls. `github-update.ts` owns guarded mutation and readback; `github-body.ts`
owns schemas. Rendered tables are projections, never reverse-parsed as authority.
T3 owns independent conversations, execution, capacity sources and schedules.

`config.ts` validates trusted project, role, profile, verification and external-source
configuration. `authorization.ts` checks immutable CLI startup role/session against
`roles.<id>.permissions`. Command metadata is declarative JSON validated against
the same capability schema; all execution and filtering remain in TypeScript. GitHub operations additionally verify exact assignment,
version, requirements snapshot, candidate and work cycle. Independent decisions
cannot be supplied by the work author or coordinator. Explicit retries retain
request identity and pending publication; GitHub is not a transactional database.

`command-catalog.ts` is the public Make command metadata source. Help and bounded
role bootstrap use it; `command-help` derives input schemas directly from the
execution Zod schemas. `cli.ts` dispatches shared functions; Make executes source
through pinned tsx. No SQLite store, alternate state engine, MCP server, automatic
T3 client, scheduler or replacement task source remains.

`verification.ts` runs only configured named Make targets at the expected clean
checkout and exact HEAD before and after execution, returning bounded results.
It has no persistence dependency. `capacity.ts` reads an optional bounded command
source and sanitized short-lived cache; absence remains unknown and advisory.

Tests directly exercise owning functions with synthetic observations and controlled
process boundaries, including lifecycle/restart reconstruction, ownership,
invalid transitions, retries and exact-revision verification. One actual Make
bootstrap checks the public source-execution path. Coverage remains 100% in all
four dimensions. JSCPD scans authored runtime/tests with zero clone/dead-code
findings, unchanged detector settings and negative quality probes.
