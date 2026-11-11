# project-24-7

A prototype of a configurable production-process service for agents working in
T3 Code. Configuration defines projects, roles, profiles, stages and permitted
transitions. SQLite records tasks, assignments, session bindings and evidence.
Role-bound tools let agents advance work without loading an instruction library.

The user talks to a coordinator in a persistent T3 dialog and can talk directly
to specialists in their own top-level dialogs. The coordinator keeps production
moving; specialists perform analysis, implementation, review or monitoring.

## Status

The local prototype implements YAML configuration, SQLite workflow state,
role-bound CLI tools and a CLI lifecycle demonstration. Independent review,
the demo, a live T3 handoff and the final post-hardening quality gate passed.
See [acceptance](docs/acceptance.md) for evidence and limitations.
T3 session launches use an explicit coordinator handoff, not an automatic adapter.

## Development

Node.js 22.13 or newer is required. On Node 22, built-in SQLite is experimental.
From the repository root:

```sh
make setup
make check
make demo
```

`make setup` installs pinned dependencies with `npm ci`. `make demo` directly
exercises implementation, checks, independent review and acceptance against a
temporary database, then removes it. Its check evidence is a labelled fixture;
no target-project command is executed. `make help` lists the individual gates.

Every completed implementation must pass `make check`: tests with 100% coverage
in all four dimensions, zero JSCPD duplication and zero JSCPD dead-code findings,
alongside typechecking and build validation. See [agent rules](AGENTS.md).

GitHub Actions runs `npm ci` and every stage of `make check` for pushes to `main`
and explicitly for feature candidates through `workflow_dispatch`, on the Fleet
self-hosted runner labels `[linux, fleet-ci]`. Feature pushes and pull requests
do not submit jobs. Dispatch supplies `expected_sha`; the job rejects a mismatch
between requested SHA, run SHA and checkout before installing. The runner group must
allow this repository; enabling Actions alone does not grant runner access.
The check job has a 20-minute execution timeout. Its dependency-free phase
runner records actual stage exits and bounded diagnostics before generating one
Actions summary and retaining the structured result and command log for seven
days. Installation or gate failure keeps the job red even when evidence uploads.
Verify the actual run's commit SHA, job runner and conclusion before treating
hosted CI as passing. A queued job or an empty check list is not success.

CI selects Rolldown's pinned WASI binding with `NAPI_RS_FORCE_WASI=error` to
avoid the native binding during Vitest startup. This retains the same Vitest
and V8 coverage gates and fails if the WASI binding cannot load. Reproduce that
CI path locally with `NAPI_RS_FORCE_WASI=error make check`. The previous native
path on candidate `1d819018` failed before tests with SIGILL (exit 132) on
`fleet-ci-01` in runs `42879409628` and `42879453849`; these runs demonstrated
failure propagation, not a passing quality gate. CPU incompatibility is a
working hypothesis, not a confirmed diagnosis.

CI attempts project/ref-scoped local npm content before a conditional cloud
archive restore. Local state is an untrusted performance hint; every run still
executes locked `npm ci` and the full gate. See [npm cache behavior and trust
limits](docs/npm-cache.md) for identity, recovery and evidence.

## Specialist startup

Give a specialist one command, with any configured role name:

```sh
make context-get ROLE=implementer PROJECT=sample
# Optional alternative factory configuration:
make context-get ROLE=reviewer PROJECT=sample CONFIG=examples/factory.yaml
```

This is a self-sufficient standard bootstrap; a coordinator-written prompt is
not required. It returns versioned JSON with stable policy and capability-based
role instructions, available tools, execution profile, configured stage transitions
and evidence requirements, and product/technical context pointers. Additional
context for a particular task is optional separate input and cannot override the
factory policies. `worker` is an example role name, not a reserved built-in role.

For the configured coordinator, the same bootstrap includes its complete narrow
contract: arrange one owned T3 wakeup schedule, reconcile SQLite production on
ticks or agent replies, advance ready state-machine transitions and launch the
needed specialists with a short direction plus their reproducible bootstrap
command. It handles user intervention and delegates implementation, domain
analysis and review. Resume reuses the owned schedule ID; registration does not
prove reminder delivery. This is operator-executed policy, not a factory
scheduler, and running context-get does not create a schedule.

Startup is read-only with respect to production state: it does not open SQLite,
claim work, grant tools or change the startup-bound CLI identity.
Runtime Make commands execute source through pinned local `tsx` without compiling;
stdout is one JSON document, bounded to 16384 UTF-8 bytes. See the
[startup contract](docs/interfaces.md#read-only-startup-context) for failures and
how this differs from assignment-owned `context.get`.

Project configuration can name a delegated product owner in `deliveryAuthority`.
The example delegates the nine approved prototype tasks to the root T3 thread;
scope questions and acceptance packets go there while that mandate is active.
Its decisions are recorded as delegated authority, never as human actions.
Unconfigured projects retain the user as decision owner. Delivery still requires
the current approved task, exact independently reviewed revision, real quality
gate and scoped product-owner acceptance, followed by expected-head guarded merge
without admin/bypass. Bootstrap guidance grants no runtime permissions. Hosted
checks absent from GitHub are not green; the owner explicitly accepted the local
gates for PR #2 before its guarded merge. The coordinator persists this scoped
mandate with its existing alarm context so ticks/resume do not repeat resolved
approval questions. No additional work beyond the approved backlog is implied.

## Capacity

`make capacity [CONFIG=path]` reads an optional configured external JSON command
source and returns sanitized observed quota/freshness. Fleet's existing
`make -s agent-capacity FORMAT=json` is the first supported source protocol; its
collectors and credential handling remain there. Capacity is advisory, not a
workflow gate or model selector. The portable example remains unconnected. See
[capacity contract](docs/interfaces.md#advisory-capacity-command) for configuration,
fixed execution bounds and snapshot reuse; [live smoke](docs/capacity.md) records
the actual source verification.

## Manual intake and agent connections

Create a task in the sample project:

```sh
node --import tsx src/main.ts --config examples/factory.yaml --db .state/factory.sqlite \
  --role coordinator --session director call task.create \
  '{"requestId":"first-task","projectId":"sample","processId":"feature","title":"Prototype task"}'
```

Use a stable `requestId` when retrying the same request. Edit
`examples/factory.yaml` or provide another config to point at target projects.
Project roots resolve relative to the configuration file; context pointers
resolve inside that project root. Execution profiles name the intended T3
provider/model and do not install or authenticate them.

The operator supplies role/session at CLI startup; tool arguments cannot select
another identity. Factory calls use the same config and database. Inspect a
role's tools by replacing `call task.create '{...}'` with `tools`.
See [tool contracts and T3 handoff](docs/interfaces.md) for the complete protocol.

## Scope

The first prototype provides durable workflow state, role-specific CLI
tools, project context pointers, revision-bound verification and a runnable CLI
scenario. T3 session creation can use a durable launch intent followed by an
explicit binding to the top-level thread created through T3's real tools.
The coordinator requests a launch intent, creates the actual independent dialog
with T3 tools, and records its returned thread ID and URI with `launch.bind`.
The user may speak directly to that specialist; a subagent relay is not required.

Task sources and quota providers remain replaceable ports. Manual task creation
is sufficient for the prototype; choosing a task-management product is deferred.
T3 already owns sessions, schedules and model execution. We do not replace them.

## Verification

`make verify` executes a named project-configured Make target and automatically
records bounded command/result evidence for an owned assignment's exact revision.
The sample's `CHECK=quality` selects the real `make check`. Supply explicit
`TASK`, `REVISION`, `CHECKOUT`, `ROLE`, `SESSION`, `CONFIG` and `DB` selectors;
submit work first. See [verification contract](docs/verification.md).

The approved new pilot uses GitHub as its sole durable production truth. This
SQLite workflow retains legacy history and in-flight tasks; this change adds no
pilot dual store, migration or GitHub adapter. Exact revision/cycle semantics and
allowlisted verification are reusable contracts for the separate pilot owner.

## Current limitations

- `check.record` stores an agent's declaration of a check result. It does not run
  shell commands, retrieve CI evidence or authenticate that a command passed.
  `check.run` separately executes configured local Make targets and identifies
  automatic runner evidence; it does not authenticate external hosted CI.
- There is no automatic T3 runtime adapter or external task-source integration.
  Optional command-backed capacity reads an existing external quota source; absent
  configuration remains unknown. The coordinator performs the
  documented launch/bind handoff using T3's genuine tools.
- Identity and capability enforcement protect this local service. An agent with
  unrestricted shell access can start another process or alter local files; this
  is not an OS sandbox or a multi-tenant authentication boundary.
- SQLite preserves production records across restart. It does not preserve
  running external processes or guarantee exactly-once external side effects.

## Design and requirements

- [Architecture and module boundaries](docs/architecture.md)
- [Accepted Fleet process provenance](docs/salvage/fleet-process.md)
- [Active startup and quality-gate change](openspec/changes/role-context-bootstrap/proposal.md)
- [Scoped delegated delivery change](openspec/changes/scoped-delivery-authority/proposal.md)
- [Prototype change](openspec/changes/bootstrap-factory/proposal.md)
- [Acceptance requirements](openspec/changes/bootstrap-factory/specs/factory/spec.md)
- [Implementation checklist](openspec/changes/bootstrap-factory/tasks.md)
- [Verification record](docs/acceptance.md)

OpenSpec is used to develop this repository, not to feed factory work. Its
repo-local structure was initialized with OpenSpec 1.17.0. The proposed design
draws on the supplied DeepSeek Super-agent article; direct specialist dialogs
and role-specific state-machine tools are explicit user requirements that differ
from the article's centralized external interaction.

For a direct authenticated CI observation independent of T3's watcher:

```sh
make ci-status SHA=<full-current-sha> REF=<current-feature-ref>
# Optional RUN=<id> observes only that run's current attempt.
```

Read JSON `status`, not the command exit code, as the native CI result. The
additive `brief` immediately names the exact SHA/run/attempt, failed stage,
available diagnostic, stage metrics, evidence links and next action. Its shared
[check-result formatter](docs/ci-brief.md) also generates the Actions summary. Required jobs,
run and job conclusions must all be terminal successful. See the
[direct CI contract](docs/interfaces.md#direct-github-ci-snapshot) for configuration,
negative states, execution bounds and explicit PR merge identity. Call once after
relevant events/ticks; empty checks and watcher silence are never green.
Existing verified green at the current SHA is sufficient, including across PR
stage changes. Pending means wait for its existing run; no duplicate submission.
Missing/stale evidence returns an explicit SHA-bound manual dispatch suggestion;
failed/cancelled evidence requires inspection and an explicit current-SHA retry.
`pr-check` does not dispatch or rerun CI. An authorized agent/operator executes
the separate suggested GitHub command after the final local gate without a new
human permission prompt. See the [manual candidate policy](docs/manual-ci.md).

## GitHub pilot PR readiness

The issue #8 pilot uses GitHub as sole production authority; legacy SQLite work
continues separately. Project `githubReadiness` configuration defines repository,
sole body-writer account, required native check names and stable outcome rows.

```sh
make pr-status PR=16 ISSUE=8 FORMAT=markdown
make pr-status PR=16 ISSUE=8 FORMAT=json
make pr-status-update PR=16 ISSUE=8
# Optional configured project/config: PROJECT=sample CONFIG=examples/factory.yaml
```

Rendering is read-only. Publishing replaces only the marked readiness section,
preserves human prose, checks current observations and exact readback, and skips
identical updates. The assigned body writer runs it after first PR creation,
each candidate change and before handing off their own evidence. Only one writer
acts on a given body at a time; coordinator publishes later facts through this command.
Never fill another role's verdict. API failures abort visibly; inspect uncertain
writes before explicit retry. A concurrent edit can still race GitHub's
nontransactional update: this is not exactly-once or OS-level role authentication.

Current output combines native exact-head CI/reviews with canonical managed BODY
results and independent decisions. Native CI pass alone is not overall readiness.
Use the [worker completion protocol](docs/worker-protocol.md) for assignment,
result publication, explicit retry, CI and delivery. See [pilot design](openspec/changes/github-production-pilot/design.md),
[coordinator entry](docs/coordinator-entry.md) and [filled example](docs/examples/pr-readiness.md).

The dependent task-status slice adds `make task-status ISSUE=8 FORMAT=markdown`
(or `FORMAT=json`). It reads canonical GitHub assignment/reconciliation/binding
and worker-progress comments plus configured children #11–15. Output names the
wait reason, assigned owner or explicit unassigned, next permitted action/trigger,
source timestamp and references. Parent-scoped child progress is a declaration,
not a fabricated child assignment or independent readiness verdict. Current MAIN
requirements are hashed; changed requirements block work until reconciliation.
Rendering, labels and managed headers never create progress or ownership. This
slice does not implement assignment/decision mutation or live acceptance.

The sample coordinator uses its separate `coordinator` profile declaring
`codex` / `gpt-6.1-terra`; shared `default` and specialist role profiles are
unchanged. This declaration does not apply a model to an existing T3 thread.
T3 runtime selects the actual model and medium reasoning effort. There is no
automatic adapter or reasoning-options schema in the factory.

Ordinary PRs use the same harness with their actual issue: for example,
`make pr-status PR=29 ISSUE=25 FORMAT=json` and
`make pr-status-update PR=29 ISSUE=25`. `ISSUE` selects configured issue criteria
or shared task defaults; PR numbers never select issues. Explicit `CONTRACT`
remains supported and must match `ISSUE` when both are supplied. PR commands
reject an omitted issue/contract instead of reading retired pilot facts. See the
[worker protocol](docs/worker-protocol.md#ordinary-issue-selectors-and-publication)
for guarded prose cleanup, delivery, and primary owner release.
