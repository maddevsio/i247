# project-24-7

A prototype of a configurable production-process service for agents working in
T3 Code. Configuration defines projects, roles, profiles, stages and permitted
transitions. SQLite records tasks, assignments, session bindings and evidence.
Role-bound tools let agents advance work without loading an instruction library.

The user talks to a coordinator in a persistent T3 dialog and can talk directly
to specialists in their own top-level dialogs. The coordinator keeps production
moving; specialists perform analysis, implementation, review or monitoring.

## Status

Bootstrap only: architecture and acceptance criteria are recorded; runtime and
quality tooling are not implemented yet. `make check` intentionally fails until
the real gate is installed. No production integration is claimed.

## Development

Run `make help`. Node.js 22.13 or newer is required for the planned built-in
SQLite implementation. On Node 22, SQLite is experimental. Do not use newer
SQLite wrapper APIs without checking the minimum runtime.

Every completed implementation must pass `make check`: tests with 100% coverage
in all four dimensions, zero JSCPD duplication and zero dead-code findings,
alongside typechecking and build validation. See [agent rules](AGENTS.md).

## Scope

The first prototype provides durable workflow state, role-specific MCP stdio
tools, project context pointers, revision-bound verification and a runnable CLI
scenario. T3 session creation can use a durable launch intent followed by an
explicit binding to the top-level thread created through T3's real tools.

Task sources and quota providers remain replaceable ports. Manual task creation
is sufficient for the prototype; choosing a task-management product is deferred.
T3 already owns sessions, schedules and model execution. We do not replace them.

## Design and requirements

- [Architecture and module boundaries](docs/architecture.md)
- [Prototype change](openspec/changes/bootstrap-factory/proposal.md)
- [Acceptance requirements](openspec/changes/bootstrap-factory/specs/factory/spec.md)
- [Implementation checklist](openspec/changes/bootstrap-factory/tasks.md)

OpenSpec is used to develop this repository, not to feed factory work. Its
repo-local structure was initialized with OpenSpec 1.17.0. The proposed design
draws on the supplied DeepSeek Super-agent article; direct specialist dialogs
and role-specific state-machine tools are explicit user requirements that differ
from the article's centralized external interaction.
