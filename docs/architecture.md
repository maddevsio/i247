# Architecture

## Boundaries

T3 owns agent loops, model/provider authentication, top-level dialogs, schedules
and remote access. This service owns production state and role-bound operations.
A coordinator observes work and arranges the next assignment. Domain specialists
analyse, implement, review, accept or monitor. The user may intervene directly in
any specialist dialog; the specialist reports a structured outcome afterwards.

Configuration is versioned in git. SQLite keeps mutable task and assignment
state, evidence, events and pending launch intents. A coordinator conversation
can be compacted or replaced without losing production state. Actor identity is
fixed at MCP startup; a tool caller cannot select another role in its payload.
This protects service operations, not an unrestricted external shell.

## Configuration topology

A factory config binds project IDs to local roots and product/technical context
pointers; declares reusable execution profiles and roles; and defines stages,
transitions, evidence requirements and permitted assignment relationships.
Validate references before starting. Context is read only on request, bounded
and identified by source, rather than concatenated into every agent prompt.

An example process is implementation -> review -> acceptance with a rework
route. It demonstrates mechanics, not an imposed universal product process.
Revision-bound evidence becomes stale when the task's target revision changes.
Acceptance requires configured checks and independent review for that revision.

## Durable execution boundary

A launch intent records assignment, role, profile, project and task context.
The coordinator consumes the intent using actual T3 tools and binds the returned
top-level thread ID/link. Repeated binding must not create another assignment.
The prototype must not invent a T3 HTTP endpoint or pretend a mock launched a
real session. A future adapter can use T3's supported external MCP transport.

SQLite transactions arbitrate concurrent assignment claims. Explicit ownership,
versions and persistent history guard against stale reports. Restart preserves
unfinished assignments, launch intents and evidence; it does not mean that a
running OS process survives or an external side effect is exactly-once.

Capacity is a port: return observed values with freshness, or explicit unknown.
There is no invented quota estimate or account-switching policy in this version.
Task intake is also a port, initially represented by manual creation.

## Implementation ownership

| Area | Suggested modules | Responsibility |
| --- | --- | --- |
| Configuration | `src/config.ts` | Types, structured YAML parsing, reference validation and example config |
| Core | `src/domain/`, `src/storage.ts` | Task state machine, actor/assignment ownership, revision evidence and transactional SQLite |
| Boundary contracts | `src/ports.ts` | Runtime launch intents, thread bindings, capacity and intake interfaces |
| Agent tools | `src/tools.ts`, `src/mcp.ts` | Role-scoped tool discovery and dispatch, validated MCP stdio server |
| Operator entry | `src/cli.ts` | Thin CLI for config validation, inspection and lifecycle demonstration |
| Verification | `tests/`, tool config, Makefile | Lifecycle and boundary tests plus uncompromised quality gates |

The core owner settles concrete shared TypeScript types before parallel edits.
Adapters call named module functions, not test-only aggregation exports. Keep
entry points thin. Scan all authored runtime code, tests and executable tooling
for duplication and dead code; generated/build/vendor output is not source.

## References and decisions

- [DeepSeek Super-agent prototype](https://github.com/deepseek-ai/dsh-superagent-prototype): separate work state, assignments and runtime adapters.
- [T3 external agents](https://github.com/pingdotgg/t3code/blob/main/docs/user/outside-agents.md): supported external MCP integration.
- [OpenSpec configuration](https://openspec.dev/docs/configuration/config-yaml) and [CLI](https://openspec.dev/docs/cli): repo-local spec-driven change artifacts.

The supplied article is design inspiration, not a claim of available product
features. This version deliberately omits autonomous infrastructure repair,
cross-machine execution, speculative work and automatic merge.
