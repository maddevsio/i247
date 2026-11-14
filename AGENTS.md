# Working on Изделие 247

Read [principles](docs/principles.md) before starting work.

Read README.md and docs/architecture.md before editing. Use `i247 <verb> --help` /
`--schema` for commands and `i247 config reference` for the compact config reference.
See [the example](examples/factory.yaml), [schema](src/config/config.ts) and
[workflow](.github/workflows/check.yml) for their owning sources.
Approved GitHub issues and explicit manual reconciliation define scope. Use i247 for factory verbs and Make targets for repository checks/setup. Work on
feature branches and open PRs; never push ordinary changes to main.

The coordinator observes, assigns and advances work. Specialists implement,
analyse, review and accept in independent T3 threads. Route specialist questions
to the coordinator; the user may contact specialists directly.
Follow docs/coordinator-entry.md and docs/worker-protocol.md for the role's route.
Keep one writer per conflicting resource and PR body. Release before reassignment;
never revive stopped workers. Use supported publishers, not manual body edits.

Run the configured `ci.localCheck` locally (`make quick` here). Every finished
change must pass `make check` in exact-SHA CI: tests and 100% statements, branches,
functions and lines coverage, zero JSCPD duplicates and zero dead-code findings.
No weaker thresholds, coverage ignores, unused exports, test-only production
facades, scanner suppressions or scan-scope evasion.
Tests call owning functions or CLI with controlled process, filesystem and clock
boundaries. Cover real behaviour and observed failures, not hypothetical scenarios.
Avoid real Make/build/network except minimal Make wiring smoke.
Mocks exercise real decisions; never add a parallel test-only implementation.

Trusted CLI startup role/session defines identity, never operation payloads.
Commands enforce role, ownership and transitions. Evidence names the exact
revision. Review and acceptance must be independent; no self-review or
coordinator-authored worker evidence. PR review comments start with
`Review: APPROVE|CHANGES @ <sha>`; assigned decisions still use the supported command.
Persist state before side effects, retry explicitly, and never claim exactly-once
external execution. Never commit credentials or local state.

GitHub issues are the task source. T3 owns execution and schedules; external
sensor digests are scoped by [#441](https://github.com/maddevsio/i247/issues/441)
and the [principles](docs/principles.md). Do not add source integrations, model
routing heuristics, an agent loop or UI without a separate requirement.
Keep unknown capacity unknown.
