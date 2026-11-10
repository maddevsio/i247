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
Acceptance requires configured checks and independent review for that revision
and the current work cycle. Returning to a stage whose role can submit work
starts a new cycle; ordinary review/acceptance transitions retain it. Evidence
history remains intact. `src/domain/readiness.ts` provides the shared pure
projection, including legacy cycle-1 normalization. Assignment ownership checks
also require an active matching task, stage and cycle. Acceptance uses a session
independent of both the work author and current reviewer.

`src/verification.ts` executes only a trusted configured Make target at the
expected clean Git root and exact HEAD, checked before and after execution.
A durable attempt precedes execution; completion rechecks task ownership,
revision and cycle. Failed or stale runs cannot provide passing check evidence.
An interrupted run remains visibly running; an explicit retry is a new attempt.
This is local verification, not a universal CI framework or exactly-once runner.
See [the verification contract](verification.md).

The new pilot's canonical facts live solely in GitHub under its separate owner.
SQLite keeps legacy in-flight work/history; no dual store or migration is added
here. Readiness and verifier contracts are transferable without adopting SQLite.

## Startup guidance boundary

`src/bootstrap.ts` composes standard startup policy and capability-specific
instructions from validated configuration. Tool descriptions and startup
instructions share `src/tools.ts` catalog entries; runtime tools bind the
trusted actor only when `createTools` runs. Startup reads catalog metadata
without opening a store or constructing a runtime identity. `context-get` needs only role and
project selectors and returns bounded versioned JSON with relevant process rules,
profile, tools and context pointers. Optional task input remains subordinate to
these policies. It neither opens the production store nor claims an assignment;
MCP actor identity and domain authorization are separate. The configured
coordinator additionally receives `src/coordinator-policy.ts`: one owned native
T3 wakeup, event-driven production reconciliation/advancement, short specialist
handoffs and user intervention. Schedule registration/ownership bookkeeping stays
with the operator; SQLite remains production truth. This adds instruction policy,
not schedule storage or execution. Implementation, domain analysis and review stay
with specialists. Accepted [Fleet salvage](salvage/fleet-process.md) is provenance;
its future overlay is not a schema extension in this iteration. No automatic T3 client,
scheduler, model-routing heuristic or task-source integration is added.

The quality gate uses separate JSCPD 5.4.3 clone and dead-code runs. Dead-code
analysis starts at the repository root to retain cross-directory import edges,
includes tests and entry exports, and enables all finding categories. Its normal
confidence floor remains unchanged. Both scanners reject findings and empty
scans; the committed negative probe verifies dead-code rejection behavior.
Clone detection keeps the complete authored `src`, `tests`, Vitest and ESLint
configuration scope and the stricter 5-line/50-token floor. It enables consistent
identifier renaming, literal normalization, weak comment treatment, gap merging
up to 3 lines, and AST similarity at 0.85 with at least 20 nodes. The canonical
runbooks config and Makefile were read as references; their 8/70 floor, fixture
exclusion, framework hints and exception machinery are not imported.

Both runs emit compact AI output and machine JSON into separate gitignored
`dist/code-quality/duplicates` and `dist/code-quality/deadcode` directories.
AI output lists locations rather than source fragments; JSON retains complete
findings. Neither reporter limits the findings used by the zero threshold.
Negative probes run the actual configured CLI flags in temporary directories,
verify all five clone detectors individually and together, reject empty scans,
and assert all five dead-code categories including findings inside tests.
JSCPD retains package-main public exports even with `includeEntryExports` and
the explicit CLI flag; this is an observed scanner limitation, not a suppression.
The AST detector's upstream test-file limitation remains; the token detectors
still scan tests. Generated, vendor and local state files remain gitignored rather than authored
source. See the [official dead-code guide](https://jscpd.dev/guides/dead-code).

## Durable execution boundary

Projects may configure `deliveryAuthority` with a delegated product-owner thread
and explicit scope. Startup emits that decision route for every role; absent a
delegation, the owner is the user. It never grants MCP capabilities or replaces
assignment/revision enforcement. The operator persists owner/scope with its alarm
context for resume and applies exact-revision acceptance and expected-head merge
guards. Delegated decisions are not human actions. This is narrow instruction
configuration, not a universal authorization engine or automatic merge executor.
The delegated thread and scope are trimmed and must remain nonblank. This
guidance is not OS authentication or an OS authorization boundary.

A launch intent records assignment, role, profile, project and task context.
The coordinator consumes the intent using actual T3 tools and binds the returned
top-level thread ID/link. Repeated binding must not create another assignment.
The prototype must not invent a T3 HTTP endpoint or pretend a mock launched a
real session. A future adapter can use T3's supported external MCP transport.

SQLite transactions arbitrate concurrent assignment claims. Explicit ownership,
versions and persistent history guard against stale reports. Restart preserves
unfinished assignments, launch intents and evidence; it does not mean that a
running OS process survives or an external side effect is exactly-once.

Capacity uses a bounded optional command port in `src/capacity.ts` with a
sanitized schema projection in `src/capacity-schema.ts`. Explicit requests reuse
a fresh sanitized result, preserve external collector cache/backoff, and return
observed values with freshness or explicit unknown. There is no model-selection
heuristic, invented estimate or account-switching policy.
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

## GitHub pilot projection boundary

The explicit issue #8 experiment uses GitHub alone for new pilot facts; the
SQLite core above remains legacy authority only. `src/pr-observation.ts` reads
bounded native PR/check/review observations through the installed authenticated
`gh api`; `src/pr-status.ts` projects versioned project-configured outcomes and
publishes a single managed section. There is no task import, pilot DB, automatic
T3 client or lifecycle verdict inference. API or incomplete-observation failures
abort; missing facts remain unknown. The publisher checks the configured account,
observes twice before writing and verifies readback, but cannot make GitHub writes
transactional. Its body-writer account convention does not authenticate a T3 role.
