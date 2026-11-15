# Изделие 247

**Изделие 247** (*Izdeliye 247*, "Product No. 247") — an agent factory that works 24/7.
GitHub issues hold requirements, assignments, progress and decisions.
Commands enforce the work protocol and publish evidence for an exact revision.
T3 owns conversations, execution and schedules.

Read the [principles](docs/principles.md) for context engineering, sensors, a lean CLI,
configurable process and prototype-first work, and the [agent instructions](AGENTS.md).

## Prerequisites and quick start

Onboarding another repository? Follow [from project X to a running factory](docs/onboarding.md)
for repository setup, configuration, runtime installation and coordinator launch.

- Claude Code and Codex CLIs installed and authenticated, with subscriptions
  that provide the capacity needed for your assigned work.
- Node.js 22.13 or newer, npm, Git 2.36 or newer and GNU Make 3.81 or newer.
- GitHub CLI (`gh`) 2.45.0 or newer, authenticated with access to the target repositories.
- T3 Code configured with each target project and the agent profiles it will use.
- Mandatory CI in every target repository, with the `workflow` and
  `requiredChecks` configured for that project. The runner is chosen by the
  repository variable `CI_RUNS_ON` (a JSON array), defaulting to GitHub-hosted
  `ubuntu-latest`; see [manual CI](docs/manual-ci.md).

Runner lane reservation and the exact administrator steps are documented in
[manual CI](docs/manual-ci.md#reserved-delivery-runner-lane). The shared-pool setup
below remains the fallback until that configuration is applied.

Our installation uses a runner labelled `linux` and `i247-ci`. Before running
CI, the repository administrator configures it with:

```sh
gh variable set CI_RUNS_ON --repo maddevsio/i247 --body '["linux","i247-ci"]'
```

Required CI evidence uses
only the configured `requiredChecks` (`check` here); optional jobs may remain
queued, be skipped or be cancelled without blocking delivery.

From the repository checkout:

```sh
make -s setup
export PATH="$PWD/bin:$PATH"
gh auth status
i247 briefing --role implementer --project i247
i247 help
```

The live config at `config/i247.yaml` targets this repository. See
[operational stores and config commands](docs/operational-config.md). For your own target, copy
`examples/factory.yaml`, set its project root, GitHub repository, body writer,
CI workflow/checks and agent profiles, then pass `--config path/to/config.yaml`
and its project key as `PROJECT` to each command. Roots resolve relative to
the config file; see the [two-target example](examples/two-target.yaml).

Open the target repository's GitHub Issues list as the work board:
[ factory issues ](https://github.com/maddevsio/i247/issues).
`i247 board --project i247` provides the read-only CLI overview; use
`--format json` for full facts. Read an assigned issue with
`i247 task-status --project i247 --issue 140` (replace 140 with your issue).
Follow the [worker protocol](docs/worker-protocol.md) before starting work.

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

The live default config is [config/i247.yaml](config/i247.yaml). For another
repository, copy it and set the project root, repository, body writer, CI workflow,
roles and profiles. Roots are relative to the config file. Pass `--config path`
and the same `PROJECT` to each project command. The
[two-target example](examples/two-target.yaml) shows separate projects.
Both examples use `claude` / `claude-opus-5-5` for the coordinator profile.
Both examples define a separate `supervisor` profile on the same provider/model.
Bootstrap lists the role's commands and context; it does not claim an assignment.

Project `context` accepts optional reserved keys and named documents:

```yaml config=projects.example
context:
  entry: README.md
  directory: docs
  architecture: docs/architecture.md
```

Set either reserved key, both, or neither. Paths resolve relative to the project
root and must exist; `entry` and named documents must be files, `directory` must
be a directory. Briefing lists the entry to read first, the directory for further
context on demand, then named documents; it does not inline file contents.

Roles can append an optional `roles.<role>.context` list to shared context:

```yaml config=roles.implementer
context:
  - path: docs/worker-protocol.md
    section: Worker protocol
    why: Follow the assigned implementation and verification route.
```

Briefing includes shared context first, then only the selected role's entries in
list order. Omitted or empty lists add nothing. Each list allows at most 32 entries;
file paths (1–1024 characters) resolve against each project root and must be files.
`why` is required (1–200 characters); optional `section` (1–120 characters)
labels a section without checking its contents. These limits apply after trimming.
There is no selection by task type or stage.

Projects may set `supervisor: { threadId: <T3-thread-id> }` to name the supervisor
role channel for coordinator blocking questions. Coordinator briefing reports an
unconfigured channel explicitly; delivery authority remains configured separately.
See the [transport workaround](docs/coordinator-entry.md#tool-cancellation) for
cancelled tool calls and [Communication](docs/principles.md#communication) for
role and channel languages.

Supervisor startup and operating guidance comes from
`i247 briefing --role supervisor --project i247`.
Optional `projects.<project>.supervision.maxActiveImplementers` (positive integer)
and `featureFreeze` (boolean) declare owner policy for that briefing; omitted
values remain unknown. They guide supervision and do not add assignment enforcement.
The [supervisor briefing decision](docs/adr/active/supervisor-briefing-owns-startup-and-supervision-guidance.md)
records the single source and delivery requirement.

Long commands report phases, elapsed time and wait heartbeats on stderr. Use
`--quiet` to suppress progress, including dependency installation; for Make setup
use `I247_QUIET_PROGRESS=1 make setup`. Stdout and JSON results stay unchanged.

Use `i247 help --role implementer` for role-relevant tools and stage guidance,
or `i247 help --all` for the full catalog. Add `--project i247 --issue N` to
show only the current workflow stage’s verbs for that role, with a one-line reason. `command-help` requires an explicit role.
Task creation requires explicit `--state auto|backlog` (`ready` remains an alias for `auto`).
The [CLI audit](docs/cli-audit-442.md) records retained defaults and remaining parity work.

Commands print compact text by default; use `--format json` for complete machine-readable facts.
`--format brief` and `--format markdown` are text aliases. `briefing` replaces the former bootstrap command.

Selected read-only commands also support `--format html`; stdout contains only a generated file path. See [HTML views and saved owner reports](docs/html-views.md).

Generic command examples below use `--project example`. Set `CONFIG` to your own
configuration with that key, or substitute your configured project id. For this
repository, the default configuration uses `--project i247`. Replace example
issue, PR and SHA values with your assigned task and candidate.

| Command | Purpose |
| --- | --- |
| `i247 briefing --role implementer --project example` | Read role and project context |
| `i247 finding --project example --role coordinator --session actual-thread-id --class race --title "Defect" --input-file finding.md` | Record a factory finding or append an occurrence |
| `i247 task-new --state auto --project example --role coordinator --session actual-thread-id --title "Bounded task" --input-file task.md --priority medium` | Create a task through the validated template |
| `i247 task-status --project example --issue 65` | Read owner, blockers and next action |
| [Meaning-only write commands](docs/task-verbs.md) | Assign, start, report, review, release and deliver |
| `i247 decide --project example --role acceptor --session thread --issue 65 --pr 123 --verdict accept --notes notes.md` | Publish the role’s configured independent decision |
| `i247 pr-status --project example --pr 123 --issue 65` | Read PR readiness |
| `i247 ci-status --project example --sha full-sha --pr 123 --ref feature-branch` | Observe candidate CI and suggested action |
| `i247 pr-check --project example --role coordinator --session actual-thread-id --pr 123 --issue 65 --sha full-sha` | Check delivery prerequisites |
| `i247 task-deliver --project example --role coordinator --session actual-thread-id --pr 123 --issue 65 --sha full-sha` | Evaluate the delivery gate |
| `make check` | Run all quality gates |

For example, after bootstrap, read issue 65 and its assignment with
`i247 task-status --project example --issue 65 --format json`. Create a feature branch,
make the change, run the configured local gate, push and open a PR to main with `Closes #65`.
Use the [write command reference](docs/task-verbs.md) to publish your result under the current assignment, then observe CI for the full
pushed SHA. Run the suggested CI command once if no run exists; reuse green CI
or wait for an existing run. Request independent review of that SHA. The reviewer
starts the PR comment with `Review: APPROVE|CHANGES @ <sha>` and records their own
assigned decision. Follow [worker protocol](docs/worker-protocol.md) through
acceptance, guarded merge and issue closure; a green check alone is not acceptance.

Keep one writer per conflicting checkout, file set and PR body. Do not restart
stopped workers. Use the actual assigned T3 thread ID as `SESSION`; role selection
is a trusted local operator boundary, not authentication against shell users.

`i247 capacity` also shows GitHub REST core and independent GraphQL remaining/limit and their UTC reset times,
using the quota-free `gh api rate_limit` endpoint. Failed observations stay unknown.
GitHub rate-limit refusals exit 2 with one sanitized stderr line; retry the same
command after the reset. Core quota observations use the same gh credentials for
capacity and assignment; differing reset windows use the smaller remaining count.
Transient REST and GraphQL reads retry at most three times with 10/20 second backoff, then refuse
with a sanitized diagnostic. Retry-After is honoured; delays beyond the read budget return a refusal instead of sleeping.
Transient writes refuse with exit 2 and an explicit same-command retry; retries observe the outcome before repeating a mutation.

`i247 capacity` collects subscription quotas in TypeScript by default, without Fleet or Python.
Codex uses the local `codex app-server` account/rate-limit read endpoints; Claude uses
read-only OAuth usage with credentials from `$CLAUDE_CONFIG_DIR/.credentials.json`
or `~/.claude/.credentials.json`. Tokens are never refreshed, logged or cached.
Read `products[].quota` for windows, Codex banked reset counts/expiries and credit
balances, and `observed_at`/`freshness`. Capacity observations are read-only; coordinator-only `capacity-reset` consumes banked resets through configured ordered throttle remedies (see [capacity](docs/capacity.md)). Resets and balances in ordinary observations are display only;
unexposed values remain unknown.
OpenCode reads the active local Go credential and its usage endpoint; Kimi reads its
2.x OAuth store, using an explicitly configured `KIMI_API_KEY` only after OAuth expiry.
Successful observations are saved without secrets under `$XDG_CACHE_HOME/i247/capacity`
(or `~/.cache/i247/capacity`). On 429 or a transient provider failure, the same
provider/account's latest success remains visible for up to one hour with
`status: unknown`, `freshness: last_known` and its original observation age.
Failures never replace saved successes; without a matching success, capacity stays unknown.

Optional `capacitySource: { command: [program, arg], cwd: /path, cacheFile: ../.state/capacity.json }`
selects an external JSON source. Paths are relative to the config file. Only successful
external snapshots are cached for 60 seconds; malformed output includes a fixed
JSON/schema diagnostic without source contents. External commands receive the environment
without `MAKEFLAGS`, `MFLAGS` and `MAKELEVEL`. See [capacity](docs/capacity.md).

Roles may declare ordered `candidates` directly from the provider's model pool;
no named candidate profile is required. Optional `effort` passes through to the launch hint:

```yaml config=roles.implementer
candidates:
  - { provider: codex, model: gpt-6.1-sol, effort: high }
  - { provider: opencode, model: opencode-go/deepseek-v4.1-flash }
```

`task-assign` returns a `launch` object in JSON and a launch hint in text. It
selects the first candidate with fresh, complete provider quota above every
observed window's `belowPercent` threshold (equality is eligible). Observed
windows without an explicit rule inherit the provider's highest entry threshold;
missing configured windows remain unknown.
A provider crossing a threshold is skipped until that window resets; this
cooldown persists in the existing project-local throttle store across commands.
All observed provider windows participate, including OpenCode monthly quota;
the latest-reset exhausted window binds the reported provider cooldown.
After reset, fresh observed quota is required before preferring that provider again.
Missing policy, stale observations, incomplete pools and expired windows stay
unknown and are skipped. If all candidates are exhausted or unknown, assignment
still proceeds with an explicit notice for the coordinator to choose a launch.
Provider observations do not prove model-specific availability. Roles without
candidates keep their configured profile. Coordinator and supervisor stay on Claude;
OpenCode candidates currently apply only to implementer, pending reviewer quality evidence.
Read JSON status as the CI result;
command exit success alone does not prove CI success. Configured contract selectors
and required checks govern readiness. Supervisor handles current user-approved GitHub
tasks and explicit manual reconciliation within the delegated product scope.
See [coordinator entry](docs/coordinator-entry.md) for routing policy.

Every finished change must pass `make check`: typecheck, lint, tests with
100% statements, branches, functions and lines coverage, zero JSCPD duplicates,
zero dead-code findings, and build. Do not weaken thresholds or add suppressions.
GitHub Actions must pass `check` for the exact candidate SHA.

ESLint limits complexity to 15, function length to 60, nesting depth to 4 and
module length to 300 for source and tests; blank lines and comments do not count
toward length. `make health` prints source health and complexity with the files driving the score.
`make check` enforces four committed raw-count ceilings (clones, cloned lines,
dead-code findings and dead-code lines); the baseline may only tighten. Health
and complexity scores are informational. See [code structure and reports](docs/code-quality.md)
for the rule boundaries and the dead-code analysis scope.

Vitest runs locally and in CI, including `make check`, default to one
quarter of the available CPUs, rounded down with a minimum of one worker. Set
`VITEST_MAX_WORKERS` to override this cap; runs print the selected value in one
line. The cap is defined only in `vitest.config.ts`. The hosted unit step explicitly
sets two workers on the observed two-CPU runner; other phases retain the default.
Forks remain the default because executable/runtime tests require process-level
working-directory changes. See the [suite review](docs/test-suite-review.md) for
measurements.

See [architecture](docs/architecture.md), [CLI details](docs/interfaces.md),
[coordinator entry](docs/coordinator-entry.md), [verification](docs/verification.md),
[manual CI](docs/manual-ci.md), [CI results](docs/ci-brief.md) and
[npm cache](docs/npm-cache.md).

Live coordinators must use a verified runtime, never a development checkout.
Run `i247 harness-install --config /absolute/factory.yaml --ref origin/main` once;
subsequent explicit updates use `harness-update` with the same arguments. These
commands default to `~/.local/share/i247/runtime`; override
`HARNESS_RUNTIME` for another location. Invoke live commands with
`<runtime>/bin/i247 --config /absolute/factory.yaml ...`.
See [runtime updates](docs/harness-runtime.md).

`i247 github-inventory` lists the reviewed per-verb request budgets by REST and
GraphQL transport (`--format json` for fixture data). Each row names a tested
scenario; pagination, retries and CI attempt verification can add work. Commands
print REST/GraphQL request counts and observed GraphQL primary points; `+unknown`
means a charged request did not return a usable cost. GraphQL admission uses
`projects.<project>.capacity.github.graphqlReserve` (see [generated defaults](docs/configuration.md#generated-schema-defaults)), independently
of the existing core reserve. Configured priority reserve authority applies to
both buckets. `capacity` reports each bucket's reserve and low/available status.

The board bulk reader uses the shared GraphQL client, small nested connections,
complete-page guards and an explicit query cost/node calculation. CI identifies
workflow/head/event/run attempt through GraphQL. Since CheckRun has no attempt
field, candidate jobs retain a REST attempt-membership check; that fallback adds
one request per inspected run, rather than rediscovering CI for unrelated PRs.
The board preserves unknown facts and refuses incomplete GraphQL collections.
Use `i247 <verb> --help` / `--schema` for commands.
`i247 config reference --format text|md|html` renders a compact configuration
reference from the current schema; `i247 config show --project i247` shows
effective operational values. See the [commented example](examples/factory.yaml),
[config schema](src/config/config.ts) and [workflow](.github/workflows/check.yml).
Generated reference documents are not committed or generated during delivery.

Migration for running agents (#286): factory Make targets have been removed.
Use `<checkout>/bin/i247 <verb> --flag value` or the package-installed `i247`.
For live writes use `<runtime>/bin/i247`; continue using `make setup`,
`make check` and the hosted `make ci-check` entry point. Pass `--role` and
`--session` explicitly; environment variables do not select identity. Text now
travels directly in flags (`--summary 'text'`, `--title 'text'`); existing
Markdown/operation file inputs use `--input-file`. Caller cwd is preserved, and
`--checkout` remains available for an explicit worker checkout.

Existing legacy storage is reused in place; new installations use i247. See
[rename compatibility](docs/adr/active/i247-compatible-rename.md) for runtime, cache and lock fallback.

Each verb accepts the same request through flags or `--input request.json`.
Use `--input -` to read a JSON object from stdin. JSON keys match flag names;
number selectors use decimal strings, and switches use booleans. Keep trusted
`--role` and `--session` in startup flags. Do not mix request flags or positionals with JSON; project belongs in the payload.
`--config`, `--format` and `--quiet` may remain startup flags if absent from the object.
Use the startup `--quiet` flag to suppress dependency-bootstrap progress too.
`i247 <verb> --schema` prints payload and JSON output schemas; trusted identity
stays in startup flags. For configured decision verdict enums, include
`--project`, `--role` and the selected `--config` when requesting the schema;
`--help` and `command-help <verb>` derive parameters from the input schema.

For reads: `i247 task-status --project i247 --issue 287 --format json`.
For text writes:

```sh
printf '%s\n' '{"project":"i247","issue":"287","pr":"123","summary":"Verified result"}' |
  i247 task-impl --role implementer --session "$T3CODE_THREAD_ID" --input -
```

`review` and `decide` accept inline `text` instead of a `notes` path.
`task-new`, `task-edit`, `finding`, `task-update` and `task-decision` accept
inline `text` instead of `input-file` (operation JSON is a string for the latter two).
Existing file flags remain supported. Text is the default output; `--format json`
selects machine output (`brief` and `markdown` remain text aliases).

Long-text verbs (`review`, `decide`, `task-impl`, `task-new`, `task-edit`,
`finding`) also accept YAML front matter followed by a Markdown body:

```markdown
---
project: i247
issue: "289"
pr: "123"
---
Verified the assigned criteria with current evidence.
```

Save this as `result.md` and run `i247 task-impl --role implementer
--session "$T3CODE_THREAD_ID" --input result.md`. The body maps to `summary`
for `task-impl`, and `text` for the other verbs; `--help` and `--schema`
include each verb's body field and example. Body bytes after the closing
`---` line are preserved, including leading/trailing whitespace and line endings.
Front matter accepts scalar values only; quote numeric IDs because the shared
schema requires decimal strings. Boolean switches use YAML booleans. Duplicate
keys, aliases, all explicit YAML tags, nested values and body fields in front matter refuse.
Keep role/session in startup flags. File extensions do not select the encoding:
a leading `---` line detects Markdown; otherwise input is JSON. Use
`--input-format json|markdown` to select explicitly, including with `--input -`.
Prefer front matter + Markdown for long text and JSON for short requests.

`i247 sense --project i247 [--sensor capacity|board|conflicts]` observes sensors
in compact text (one line per sensor) or `--format json`. An all-sensor read
starts independent observations with a 10-second budget each; slow readers return
`pending/slow` with unknown act-now state. Built-ins reuse capacity, readiness board
and conflict hotspot readers. Board observes recent workflow runs once for all PRs;
CI outside that bounded observation remains unknown and points to `ci-status`. Each result includes its output schema, observation time, data,
`actNow` and crossed thresholds. Unknown capacity remains unknown.

Projects can configure `sensors` by ID. Omitted built-ins are enabled; `enabled:
false` disables one. `audience` selects interested roles (`--role` filters the
report); an empty audience includes everyone. Additional IDs require `command`,
an argv array executed without a shell in the project root. Commands must print
a JSON object and finish within 30 seconds. Threshold `path` uses dot-separated
fields (including array indexes); `above` signals only for a numeric value strictly
above the configured bound. Missing or nonnumeric values do not signal.

```yaml config=projects.example
sensors:
  conflicts:
    thresholds: [{path: files.0.count, above: 2}]
    audience: [supervisor, coordinator]
  workload:
    command: [node, scripts/workload.mjs]
    thresholds: [{path: active, above: 4}]
```

`i247 schedule run --project i247 [--dry-run]` performs one configured sensor
observation/delivery pass. External timers own cadence; T3 ticks remain
self-reminders and wake-ups. Use `i247 schedule loop --project i247` for a foreground scheduler (60 s tick). See [the cross-platform startup and recovery guide](docs/external-schedules.md).
