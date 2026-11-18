# Architecture

The [Architecture decision catalog](adr/README.md) records accepted decisions and their reasons;
acceptance does not imply implementation has shipped.

Use `i247 <verb> --help` / `--schema` for available entry points and the
[config schema](../src/config/config.ts) and [example](../examples/factory.yaml) for fields and examples.
`i247 config reference` renders a compact schema view; `i247 config show` observes operational values.

See the [worker protocol](worker-protocol.md) and [quality rules](../AGENTS.md)
when changing the implementation. Per-verb directory entries in `src/commands/<verb>/entry.ts` register their
metadata and execution. Directory discovery assembles the catalog and Zod schemas; flags, JSON and front matter + Markdown share validation, help and schema generation. The legacy `commands.json` snapshot
is retained for smoke compatibility with older runtime installations; new verbs
do not edit it.
The Markdown decoder maps scalar front matter and the unchanged body to that
same request object; encoding metadata declares each supported verb’s body field.
Command lifecycle descriptions remain in the [write-command reference](task-verbs.md).

Role names and execution placement grant no authority. Concrete permissions govern
assignment, release, direct readiness, guarded delivery and capacity reset spending.
GitHub publication still requires its transport permission. Workflow entry roles
name planning actors; explicit stage roles or decision references name subsequent
owners. Missing or ambiguous delivery routes are diagnosed rather than replaced by
a global coordinator. Task/session ownership and independent revision-bound decisions
remain authoritative. Topology contains placement, parent and cold-start entrypoint
only. Installation configuration conversion and restart are one-time operator actions
with effective-value and actual binding readback, outside the runtime.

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
identifiers rather than credentials or raw subprocess errors. Long task verbs use the shared `runTaskVerb` dispatcher; board, handover, CI,
delivery queues and runtime updates wrap their CLI invocation. The CLI reporter
starts before throttle preparation; internal task dispatch reuses that invocation.
Capacity collection reports its wait reason while throttle preparation is pending. `--quiet` suppresses
progress, including dependency bootstrap. Synchronous backoff services heartbeat
boundaries explicitly; npm has an asynchronous child reporter. Writer locks wait up to two minutes before refusing. Foreign unfinished receipts
and pending publications are reobserved at process entry for up to two minutes,
after each attempt has released its writer locks. Only pre-effect admission
contention is retried automatically; uncertain external effects retain explicit retry.

`githubAccountingSnapshot()` returns a detached, deeply frozen observation of
command calls and writes by REST/core and GraphQL bucket. It reports GraphQL
points as unknown while charged cost is pending or unavailable, and all counters
as unknown outside a command. `github-progress.ts` adapts these observations for
the reporter; opaque merge/close CLI operations keep their points unknown.

Operational configuration uses schema metadata (`operational: true`) to select
project-relative keys. `loadConfig` combines tracked structure with the selected
store and validates the complete result on every invocation. `config show`
reports each effective operational value and its source. `config set` and `config unset` require
trusted coordinator/supervisor identity and released code; invalid keys and
values refuse before any store write. Unset removes one override and restores
the tracked value/source; an absent override is a no-op. See the operational configuration ADR.

`deliver-queue` resolves `delivery.strategy`. Explicit `serial` sends one decided
PR per candidate CI regardless of `delivery.batch.max`; explicit `batch` groups up
to `delivery.batch.max` (default 3). Omitted strategy keeps legacy max-based
behavior: a cap of 1 is serial, a larger cap batches. The strategy and cap are
operational policy, so operators can switch them through the existing config store
without a PR or delivery cycle. Freshness stays independent, and head-contains-base
remains serial. Batch delivery builds a deterministic ordered
merge chain on a temporary candidate branch and runs exact-commit CI once. Before
each merge, it reobserves every admitted head, PR state and decision, and checks the
live base. After a merge it verifies the actual tree against the tested prefix
before continuing. Each issue retains the batch candidate, CI run and position in
its delivery verification record. Conflicts are skipped. Invalidated batches and
red CI fall back to ordinary single delivery; there is no bisect. Unknown CI or
uncertain writes stop the batch for explicit recovery.

Delivery ordering is owned by `delivery.ts` through the narrow `DeliveryForge`
interface. The GitHub adapter persists the observed merge/base tuple before the merge,
then records a post-merge first-parent comparison and warns on a mismatch or
unavailable proof. This detects an accepted residual race; no atomic base guard
is claimed. Already-merged recovery does not request new merge-result CI.
The adapter keeps publication guards and merge/readback before issue closure,
durable delivery recording and label refresh, then branch cleanup and dependent
promotion. Merge-result deletion uses an exact lease; a failed deletion whose
readback shows the ref gone or moved emits a notice and continues. Its owned
readiness query reads the candidate,
issue decision metadata, live default-base comparison and head check suites in
one GraphQL request (1376 bounded connection nodes, estimated one primary point).
Large connections fall back to the previous paginated readers and their existing
refusals; inconsistent candidate identities refuse. Native CI
retains the independent REST job-attempt membership verification used by the board;
GraphQL CheckRun does not expose an attempt. With `head-contains-base`, the normal candidate snapshot uses at most two
calls for its readiness snapshot: one GraphQL query and one REST attempt-membership check.
The snapshot also includes bounded file paths and live-base CI suites. Complete
added/modified/deleted paths establish the workflow-scope preflight; other changes,
workflow paths and incomplete file connections retain the complete paginated REST
file reader. Workflow preflight reuses the active token OAuth scopes from the same
GraphQL response headers; absent scope observations retain the REST header reader.
Receipt retirement reuses the observed issue body and candidate for decision-history
protection, retaining pre-write comparison and readback. An unchanged delivery
confirmation reuses the immediately verified publication readback; a canonical
metadata change or another body write still requires its own confirmation read.
The controlled workflow readiness profile drops from eight requests/two writes
to four requests/two writes, and an unchanged repeat needs one query/no writes.
These process-boundary budgets do not establish the live under-five-second AC.

Merge-result readiness uses four requests in two sequential rounds. Round one is
the GraphQL snapshot, including the identity step (number 5) from each check run.
Its input-derived full tuple claim, or a legacy full workflow run title, supplies
addresses for three concurrent REST reads: factory refs, the claimed merge commit,
and exact-attempt jobs. The merge-result query bounds 2426 connection nodes
(12 estimated primary points); head-only snapshots retain 1376 nodes (one point).
A missing, moved or incomplete identity step falls back for short titles. The ref must select that exact commit, its two ordered
parents must match the live base and PR head, and job ownership must match the
run/attempt/commit. The batch holds three ordinary read admissions, accounts for
each request, and bounds each child to 30 seconds and the batch to 35 seconds.
GraphQL cannot observe custom factory refs, and its potential merge can retain an
old base; neither supplies authority for the selected tuple. Missing, ambiguous
or disagreeing evidence uses the existing safe CI reader. Other readiness verdicts
retain its refusal guidance. Workflow changes additionally read the active token's
OAuth scope header before writes. Known missing workflow scope
refuses before writes. Merge refusals report invocation write requests and whether
each completed or has an unknown outcome. The default
`merge-result` strategy additionally observes the generated merge and its ordered
parents, current base, and tuple-bound workflow run/jobs. Immediately before merge,
the forge rechecks current-base merge CI without changing the PR head. This fresh
observation uses the same two-round CI reader: a GraphQL default-base/head-suite
query followed by concurrent ref, commit-parent and exact-attempt job reads.
It does not reuse readiness CI across publication writes. Uncertain evidence
retains the complete CI reader and the existing freshness refusal text.
Pagination and additional workflow runs are exceptional paths that make extra
reads while preserving existing readiness verdicts and refusals; the normal-path
budget does not create a new refusal condition. Already verified exact-head CI in the
same command is reused. Publication mutations and their safety readbacks remain
separate from this read snapshot.

`i247 conflict-hotspots --since 1d` reads Git merge history across all local refs and counts each
file with a manual merge resolution once per merge, ordered by count then path.
Durations accept positive integer seconds, minutes, hours, days or weeks (`s/m/h/d/w`).
Use `--format json` for the same counts as structured data.

New verb flags are scoped to that verb; existing registrations explicitly retain
the legacy global option vocabulary for compatibility. Command entry modules
only register side effects and cannot export symbols; the organisation gate
enforces this boundary. The hotspot report skips octopus merges because Git
cannot produce remerge diffs for them.

The `lead-time`, `ci-times` and `coordinator-turn-rate` built-ins extend `sense`.
Lead time samples the latest 100 updated GitHub issue/PR records and uses managed
execution start, delivered-head acceptance time (or successful required-check completion),
and PR merge time. One REST read supplies the issue sample; one bounded GraphQL
query batches delivered PR merge times and exact-head check timestamps. Lead-time brief
durations use whole hours/minutes (sub-minute durations show `0m`); JSON retains milliseconds. These derived observations add no stored timestamp and grant no readiness.
Brief output includes median/max start→ready, ready→delivered and total durations.
`maxLeadTimeMs` supports numeric thresholds. CI timing scans the latest 100 successful
workflow dispatches and main pushes for full reports with passed tests,
skipping selective checks and main short passes. The native identity step supplies
the tested candidate merge SHA. It reuses the identity-bound structured stage report and completed
`test-progress.json` from that run attempt's check artifact. It returns the ten
slowest test files and median/max step and slowest-test durations;
missing/expired artifacts stay unknown. Existing sensor `audience`, `enabled` and
`thresholds` settings apply to all three adapters.

Coordinator turn rate uses `scheduling.command` (the T3 CLI executable and any
prefix arguments) and `scheduling.threads.coordinator`. The sensor and scheduler
resolve bare `t3` through PATH first, then `os.homedir()/.t3/bin/t3`. Explicit
commands are unchanged; `scheduling.command` supports an operational override for
unusual hosts. No sensor command override or inline script is needed; missing
scheduling settings keep the rate unknown.

`schedule loop` is the reconnect entry for the existing foreground scheduler.
Its lock records installation/backend identity and the process's Linux boot/start
identity. A repeated invocation reuses a verified survivor. Serialized recovery
reconciles proven dead instances and their receipts before admitting one replacement;
only matching installation/process-instance receipts can be retired. Ownerless
legacy locks remain ambiguous even when earlier guards name dead PIDs. Normal
release removes only the exact guard records registered by that lease. PID reuse
never authorizes signalling the new occupant. Darwin can start with a process-local
identity; its bounded `ps` probe supplies absence evidence, while external live-instance
identity remains unknown. Missing instance evidence or an unowned live process
remains explicit unknown. Receipt history, digest memory,
bindings, desired declarations and STOP survive recovery. `start` stays read-only
and points missing/unavailable i247 schedules to this entry; it creates no timer.

This read-only adapter calls `t3 thread show --json --messages 100`.
The installed CLI omits message timestamps, so recent turns per hour stay
unavailable. When thread `createdAt` and `runCount` are available, the adapter
returns `turnsPerHour` as total runs divided by elapsed hours since creation,
with `window: lifetime`, `since` and `until`; brief output labels it `(lifetime)`.
This includes all recorded runs and idle time, not just active work. Missing or
unusable creation time, CLI or thread activity keeps the rate unknown. No polling
or additional store is needed.

The built-in `startup-friction` sensor reads the receiving coordinator's latest
100 T3 messages using `scheduling.command` and `scheduling.threads.coordinator`,
the same settings as schedules. No inline command or literal thread is needed.
Configure its supervisor audience and numeric thresholds (for example
`counts.binding` or `maxGroupMessages`) through the existing sensor settings.

Like the #444 command adapter, this reads `t3 thread show --json --messages 100`
without a new source integration, store or polling loop. It counts only
`role=user` messages matching literal keywords: bind/assign (`counts.binding`),
launcher/runtime (`counts.launcher`), dispatch/CI (`counts.ci`), and make check
(`counts.checks`). One message may match multiple groups. Texts accompany counts
in act-now alerts; `maxGroupMessages` is also available for thresholds. These are
incoming message counts, not agent counts or proven startup questions. The CLI
lacks sender identity and message timestamps, so per-agent attribution,
launch-period selection, command-exit counts and first-output boundaries remain
unknown with a reason. A failed/malformed read returns unknown counts; an empty
sample returns observed zero. Missing scheduling settings keep counts unknown. No sender or meaning is inferred.

The built-in `message-load` sensor reads the same `role=user` messages from
`scheduling.command` and `scheduling.threads.coordinator`. It parses the configured
`communication.intents` header `<alias> · <intent>: <text>` and reports the inbound
count, counts per configured intent, messages with no or unknown intent
(`noIntent`), and `fyi` messages that repeat a verb publication (`task-impl`,
`review`, `deliver`) for the same issue. Publication evidence is a literal verb plus
a publication result word in an earlier inbound message; duplicate detection uses
the publication's issue from the sender alias first, then the text. The CLI omits
message timestamps, so live readings sample the latest 100 messages and keep
`perHour` unknown; duplicate recency falls back to transcript order. Recorded
messages that all carry `at` timestamps use the last hour and a five-minute
duplicate window. `noIntent`, `perHour`, `duplicateFyi` and `inbound` support the
existing threshold settings; board and schedule hooks use the existing sensor
settings, with no message blocking or rewriting.

For complete recorded evidence, `startupFriction` accepts an explicit snapshot.
Use a command script importing `readFileSync` from `node:fs` and `startupFriction`
from `./dist/sensors/startup-friction.js`, then print
`JSON.stringify(startupFriction(JSON.parse(readFileSync(process.argv[1], 'utf8'))))`;
pass an absolute snapshot path as the next argv argument. It groups exact
question/request text, counts each agent once per group, and reports per-agent
questions before the first push or decision (`maxQuestions` supports thresholds).

A snapshot contains `since`, `until` (UTC instants, half-open launch period),
`coordinator` (thread ID) and `agents`. Each agent carries `threadId`, `launchedAt`,
`source` (evidence reference), `firstOutput` (`position`, `at`, `kind: push|decision`,
or null while unfinished), `messages` and `receipts`. Messages carry `position`,
`recipient`, `kind: question|request|other`, and verbatim `text`. These are explicit
recorded annotations, never inferred classifications. Positions refer to the same
complete thread activity sequence. Receipts use the existing issue command
fields `sessionId`, `startedAt`, `exit`; only nonzero completed exits for that agent
between launch and first output (or observation end) count. Null messages/receipts
mean unavailable; empty arrays mean observed zero. Include all launches in the
period; an incomplete sample must not be represented as a complete snapshot.
The installed CLI's latest-message sample alone cannot supply this complete
annotated evidence; use complete T3 activity and issue receipts with references.

The supervisor owns the cold-start bench: deliberately replace the coordinator
with a fresh one (or start a second coordinator on a small task) at least daily
and after briefing, AGENTS.md, worker-protocol or config-presentation changes.
Review the sensor after each run and record the evidence and resulting fixes on
the task issue. The canonical operational practice is in supervisor briefing.

## Launcher, builds and installation locks

The Node launcher executes compiled `dist` with source maps. In a checkout it
compares the build's HEAD and dirty-tree content hash before execution and rebuilds
on mismatch. Dependencies are checked only when the lockfile hash changes or the
installed dependency marker is missing. Missing hash evidence forces an initial
locked install; newer filesystem timestamps cannot authorize that admission.
A waiter reuses dependencies only with a matching hash receipt written under the
install lock after successful `npm ci`; the launcher cannot mint that receipt.
The old launcher-owned stamp is ignored; `.state/dependencies-installed.json`
records completed installs and cannot be promoted from marker timestamps. Make targets retain their automatic dependency
preflight. `make setup` checks tools and authentication and forces a fresh install.
Packages ship prebuilt dist and run without Git, tsx or a compiler; npm creates
platform shims for the Node entry point, including Windows cmd/PowerShell shims.
Concurrent launchers wait up to three minutes on the existing build lock, reporting
one progress line, and reuse the completed build if its source stamp matches.
Builds refuse source changes during compilation. Inspect
an abandoned `.state/build.lock` before removing it and retrying. Diagnostics stay
on stderr and command output stays on stdout.
Installation uses a checkout-local Node directory lock under `.state/`;
concurrent callers wait and recheck the dependency marker before installing.
Setup holds its process group so surviving npm children retain exclusion after
the installer exits. Abandoned holder records are recovered only once that group
is gone, with the same recovery diagnostic.
Linux and macOS are supported natively; Windows is supported through WSL.
Shell entry points use POSIX sh; the Makefile requires GNU Make (on macOS,
invoke `gmake` if the installed `make` is not GNU Make). Locking, timestamps and
path handling use Node built-ins without GNU-only shell flags.
CI keeps its explicit installation flow.

Task metadata consumers use `TaskFieldsDriver` in `src/task-fields/task-fields-driver.ts`.
`tasks.driver` defaults to `native`; `labels` supports repositories without native fields or types.
The adapter retains the native schemas, GraphQL selections, mutation plans and
durable retry journals; native observation and write behavior is unchanged. The labels adapter maps configured type/priority labels and managed-body relations into the same plans.

## Side-effect and identity boundaries

Trusted CLI startup role/session defines identity, never operation payloads.
Commands enforce role, ownership and transitions. Persist state before side
effects, retry explicitly, and never claim exactly-once external execution.

Before compiling stale output, the source launcher checks tracked build inputs in
primary checkouts with one scoped `git status --porcelain`. Dirty sources refuse
with their paths and a warning that a worker may be writing outside its worktree.
Ignored launcher state and linked development worktrees do not trigger this guard.

The `ci-times` brief shows seconds and the three slowest stages and test files
for the latest successful full candidate and main runs. Short main passes are
skipped; unavailable artifacts stay unknown. JSON retains millisecond fields
for existing thresholds and exposes separate `candidate` and `main` profiles.

The built-in `delivery-waste` sensor uses `windowDays` (default 1), retained
canonical delivery/decision receipts and candidate workflow runs. It reports
`runsPerDelivery`, observed base changes for an unchanged delivered head,
decided→merged median/max and observed delivered batch positions. Runs count
attempts, with shared batch runs counted once. Only delivered PRs and merges
inside the window contribute; it does not infer missing decisions or claim
that a base change proves why an operator dispatched a run. Incomplete bounded
issue/run collections keep metrics unknown. Existing sensor audiences,
thresholds (for example `runsPerDelivery` above 2), board hooks and schedules
apply without new delivery behavior or channels.
