# Agent and operator interfaces

Build with `make build`. Start a role-bound MCP process with `make mcp` and
`CONFIG`, `DB`, `ROLE`, `SESSION` Make variables. Its stdout contains MCP only;
the build output goes to stderr. The operator chooses the identity at process
startup. Calls have no role/session override. An unrestricted external shell is
outside this local trust boundary.

Equivalent direct command:

```sh
node dist/main.js --config examples/factory.yaml --db .state/factory.sqlite \
  --role coordinator --session director serve
```

Replace `serve` with `tools` to inspect that identity's tools, or with
`call TOOL 'JSON'` to execute one. CLI and MCP share input schemas and domain
authorization. Run `make demo` for a temporary-database lifecycle through the
sample process; its check evidence is explicitly a demonstration fixture, not a
claim that an external project command ran.

## Read-only startup context

`make context-get ROLE=<configured-role> PROJECT=<project> [CONFIG=path]` builds
the runtime and runs the equivalent CLI:

```sh
node dist/main.js --config examples/factory.yaml --role reviewer --project sample context-get
```

The CLI requires exactly the config, role and project selectors. It rejects
additional positional prompts, DB/session selectors (including empty-string
values) and unsupported options.
`CONFIG` defaults to `examples/factory.yaml`; startup requires an explicit `ROLE`
and `PROJECT` (the existing MCP coordinator default does not select a bootstrap
role). Role names are looked up in the strict configuration, not hardcoded.

Successful stdout is a single JSON document with `version: 1`,
`kind: startup-context`, role, project/root/context pointers, profile, authority
boundary, stable policies, capability-derived instructions, tools, relevant
process/stage transitions and required evidence, and explicit unknown quota.
No additional prompt or optional task context is needed for the standard
bootstrap. Any task-specific context may accompany the command as separate
subordinate input; it cannot override policy or supply runtime authority.

The whole response, including its newline, is limited to 16384 UTF-8 bytes. An
oversized configuration fails as a whole without truncating instructions.
Unknown/inherited role or project keys, malformed config and missing selectors
fail without returning partial context. No source file content is concatenated:
context pointers identify relevant product/technical documents relative to the
project root. Assignment-bound content retrieval still uses `context.get` and
its path containment checks; startup pointers do not authorize outside reads.

Startup opens no database, creates no assignment and grants no runtime role.
It can run before a specialist's MCP connection exists. Tool names describe the
configured role's surface; actual dispatch still authorizes the immutable
startup-bound identity and owned assignment. Version 1 accepts no `TASK` or
`ASSIGNMENT` selector: provide explicit structured references from an actual
assignment handoff before task operations, never infer them from prose. Build
output goes to stderr; compilation may update `dist/`, not production state.

## Coordinator operating policy

Each project's optional `deliveryAuthority` is a strict object with
`kind: delegated-product-owner`, nonempty `threadId` and nonempty `scope`.
Startup returns it as `deliveryAuthority`; an unconfigured project returns
`{ "kind": "user" }`. It is a decision-routing instruction, not identity or an
assignment. The configured thread receives scope questions and acceptance packets
within that project scope. Record its decisions as delegated authority, never
as actual human actions. Persist this mandate in operator alarm context for ticks
and resume; do not turn already delegated decisions into repeated human prompts.

Merge requires the current approved task, exact independently reviewed revision,
specialist evidence, actual `make check` and scoped decision-owner acceptance.
Use expected-head guarded merge, without admin or bypass. Empty hosted check
rollup means absent, not green; local gates require explicit owner acceptance.
Missing authority or evidence goes to the decision owner. No runtime merge tool
or permission engine is added by this field.

The standard startup JSON includes `coordinationPolicy` only for
`topology.coordinator`; it is `null` for specialists and topology observers.
Renaming that role preserves the contract. This is generated instruction/prompt
policy; it neither creates a schedule nor adds scheduler state or an API client.

The coordinator has three production duties, plus user intervention:

1. Arrange a wakeup using native T3 schedule tools. Persist the returned schedule
   ID with its owning coordinator thread/session in durable operator coordination
   context. Inspect and reuse that owner-bound ID on resume; do not duplicate or
   take over another owner's schedule. Registration proves creation, not delivery
   or receipt. Explicit pause, stop or production completion permits cleanup of
   the owned schedule, with ownership and operation-result verification.
2. On a tick **or** an agent reply/completion event, read `production.overview`.
   Reconcile persisted state/version, exact-revision evidence, readiness, blockers
   and their owners. Advance ready configured transitions through factory tools;
   send blocked work to its owning specialist, or a required decision to the user.
   SQLite remains production truth. A tick does not authorize delegate
   `task_status` polling or replacing native completion events with a local loop.
3. Launch needed specialists through native T3 dialogue tools with a short work
   direction and a reproducible `make context-get ROLE=... PROJECT=... CONFIG=...`
   containing concrete selectors. Task/assignment/revision references are
   structured handoff data; extra task prose is optional and subordinate.

The coordinator performs no implementation, domain analysis or specialist review.
Direct user intervention may pause or stop production; late events cannot resume
persisted holds without an explicit authorized resume. T3 supplies the wakeup and
execution runtime. This factory does not implement a scheduler or `agent-start`
command. Schedule ID bookkeeping is an operator responsibility, not a new
SQLite production entity in this iteration.

The accepted [Fleet salvage](salvage/fleet-process.md) supplies provenance and
future gap proposals. Its unsupported overlay, quota adapter, model selection,
resource and finding extensions are not implemented by this bootstrap change.

## Tools

The sample `feature` process permits `rework` from both review and acceptance
to implementation, requiring no passing evidence for that correction route.
Use ordinary `task.advance` with the observed version. The existing engine ends
the active assignment, increments activation/version and retains audit/history;
submitting a different revision clears old evidence and requires fresh checks
and independent review. This is a configured edge, not a new engine operation.

| Tool | Arguments | Responsibility |
| --- | --- | --- |
| `production.overview` | `{}` | Read tasks, launches, sessions and audit events |
| `task.create` | `requestId, projectId, processId, title` | Idempotent manual intake |
| `assignment.claim` | `taskId` | Claim the current stage |
| `work.submit` | `taskId, revision, summary` | Submit implementation |
| `check.record` | `taskId, revision, passed, command` | Record a check result |
| `review.record` | `taskId, revision, approved, summary` | Submit independent review |
| `acceptance.record` | `taskId, revision, accepted, summary` | Submit acceptance |
| `task.advance` | `taskId, expectedVersion, transition` | Apply configured evidence gates |
| `task.stop` | `taskId, reason` | Stop work and end assignment |
| `task.resume` | `taskId` | Coordinator resumes stopped work |
| `launch.request` | `taskId, requestId` | Persist launch intent |
| `launch.bind` | `intentId, threadId, link` | Register an actual T3 dialogue |
| `capacity.snapshot` | `{}` | Configured profiles; quota unknown without provider |
| `context.get` | `taskId, topic, offset, limit` | Bounded project context |

Discovery lists only configured capabilities. Domain calls independently enforce
assignment ownership and revision/state requirements. Input objects reject extra
properties. `check.record` records the specialist's attestation; this prototype
does not run or authenticate an external CI system.

Topology observers support only `production.overview` and `capacity.snapshot`.
Project context reads require an owned stage assignment, so `context.get` belongs
to specialist stage roles and is rejected for topology observers.

Context pointers refer to files relative to the configured project root. Both
lexical paths and resolved symlinks must remain in that root. Reads return up to
8192 bytes, total size, a SHA-256 hash of the whole file and the next byte offset.
Byte ranges may split UTF-8 characters, so request text at sensible boundaries.
The hash identifies the read source; the project remains a trusted local working
tree, not a filesystem sandbox.

## T3 launch handoff

1. Coordinator calls `launch.request` with a stable request ID.
2. It calls T3's real `t3_thread_launch`, using the intent ID as
   `clientRequestId`, the configured T3 project and execution profile, and a
   bootstrap command (`make context-get ROLE=... PROJECT=... CONFIG=...`).
   Explicit task/assignment references accompany it as structured handoff data;
   additional task prose is optional and cannot override generated policies. This creates a top-level dialogue, not a child
   delegate. Retry an uncertain launch with the same request ID.
3. It calls `launch.bind` with the returned thread ID and raw `t3-thread://` URI.
   T3 may return a Markdown link; pass its URI target as `link`.
4. The specialist uses the intent's role and session ID for its factory MCP
   connection, claims the assignment and reports its result. The user can speak
   directly in that dialogue.

SQLite persists the intent before T3 is contacted. Repeated binding is
idempotent. The factory does not pretend it launched a thread or guarantee
exactly-once external effects. Configure T3/MCP credentials in the operator's
runtime; this repository never stores them.

## Advisory capacity command

```sh
make capacity
make capacity CONFIG=/path/to/factory.yaml
```

This prints one JSON document on stdout; build diagnostics go to stderr. It uses
ROLE/SESSION startup configuration (sample defaults: coordinator/operator), checks
`capacity.snapshot` authority, and does not open the production DB. MCP
`capacity.snapshot` uses the same adapter. Startup context points to this command
without executing it. Profile quota remains unknown until explicit routing binds
an allowed profile to observed source data; product names do not imply model fit.

An optional top-level configuration connects the existing Fleet source:

```yaml
capacitySource:
  command: [make, -s, agent-capacity, FORMAT=json]
  cwd: /path/to/enji-fleet
  cacheFile: ../.state/capacity.json
```

Paths resolve against the YAML file. The example factory stays portable and
unconnected by default. The command runs without a shell, with ignored stdin,
a fixed 30-second timeout and 64-KiB stream bounds. Raw stderr/errors, account,
provider labels, pool IDs and model metadata are discarded. Output keeps only
allowlisted product/source/reason enums, booleans, numeric windows and timestamps;
unrecognized source/reason strings become null.

`source` distinguishes command/unconnected; top-level status says whether a
usable snapshot was collected, **not** that any provider can run work. Inspect
`products[].quota.status`, `observed_at`, `age_seconds`, `freshness` and windows.
Unknown/unavailable source quotas remain so. Future or older-than-five-minute
observations and `last_known` quotas are unknown. Expired window percentages are
null. No automatic model choice or workflow readiness gate is added.

A sanitized cache reuses the same command/cwd result for 60 seconds, including
failure results, for a dispatch wave. Cache misses recover on explicit request;
cache-write failures do not block unrelated work. Fleet retains its own longer
provider cache/backoff. The adapter neither copies collectors nor bypasses that
backoff, polls endpoints, refreshes tokens or selects paid fallback. No source
means unknown, never invented quota. Fixed command failure reasons are timeout,
output_limit, command_failed or malformed; stale observations report stale.

## Task startup and compact diagnostics

These commands finish the inflight SQLite legacy interface. The new pilot uses
GitHub as sole durable production truth; do not mirror pilot tasks here. See the
[legacy handoff](task-context-legacy-handoff.md) for transferable contracts.

```sh
make context-get ROLE=implementer PROJECT=sample TASK=<task-id> DB=<existing.sqlite>
make context-get ROLE=implementer PROJECT=sample ASSIGNMENT=<assignment-id> DB=<existing.sqlite>
make status ROLE=coordinator PROJECT=sample DB=<existing.sqlite>
make next ROLE=coordinator PROJECT=sample TASK=<task-id> DB=<existing.sqlite>
```

All accept CONFIG. ROLE+PROJECT alone remains database-free startup guidance.
TASK and ASSIGNMENT may be combined to assert their relationship. These commands
open the existing database read-only, do not create directories or records, and
never claim an assignment, authenticate a session or grant MCP capabilities.
Assignment references must match task, project, role and current active stage;
ended or superseded references fail. Task-only input can precede a claim.
Config/database paths and objective are included in scoped startup; expectedResult
currently repeats the canonical task title because intake has no separate DoD
field. It does not manufacture acceptance criteria.

`status` exposes compact task state; `next` projects owner/action/evidence fields
without repeating task objectives and assignment details. Both include current
owner, revision, next owner action,
configured transition/version/requirements and latest-per-kind evidence
references (each labelled with revision and workCycle). They do not load the audit/history. Project output is limited to 20
tasks with `truncated`; use TASK to narrow. Configured terminal stages are omitted
unless explicitly selected; stopped tasks remain visible. Each command returns
one JSON document at most 16384 UTF-8 bytes; an oversized snapshot fails before
output. Error/build diagnostics go to stderr.

Transition `missing` comes from the shared pure `evidenceReadiness` helper used
by the state machine: exact revision, exact work cycle, latest result per kind.
Legacy missing cycles read as one without writing normalization to SQLite.
`evidenceSatisfied` reports only this evidence test plus the stop flag; candidates
remain `unverified` for content/authority and require live state-machine
revalidation before acting. Retained same-SHA evidence from a previous rework
cycle stays visible with its old cycle but does not satisfy requirements. This interface grants no authority
to bypass that check. New revision/failed latest checks cannot become passing
through earlier evidence. Task 05 owns work-cycle enforcement and the shared helper; status does not
implement a second freshness predicate or transition engine.

`reportTo` names the configured coordinator and optional project
`supervisor.threadId` for routine questions/results. `deliveryAuthority` remains
the separate scope/product-acceptance/external-rights route. Neither is an actor
credential. SQLite remains current truth; do not copy task lists into alarm files.

After `make setup`, runtime commands reuse compiled JS. Make tracks runtime
sources, compiler config, package manifests and installation metadata, rebuilding
on newer inputs or missing emitted JS. Full gates still build explicitly. Callers
that invoke `node dist/main.js` directly must run `make build` themselves.

Measured operator smoke is recorded in [task-context measurements](task-context-measurements.json).
Task startup required two commands/two output reads before (bootstrap plus a
manual task read), now one command/one output read. Initial repeated-build
bootstrap took 2801 ms; the first warm scoped command took 276 ms, with 7985
stdout bytes versus 4023 baseline bytes plus 973 task-read bytes. Startup is more
self-contained, not smaller. The bounded status/next smoke produced 9309/4504
bytes versus 63742 bytes for a read-only SQL reproduction of the legacy overview.
A missing imported JS module and a touched source both rebuilt successfully;
subsequent warm invocation did not compile. Single local samples are not latency
guarantees; production can change between reads. SQLite experimental warnings
remain on stderr and every successful stdout parsed as one JSON document.
