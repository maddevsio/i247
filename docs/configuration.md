# Project configuration

Use `i247 config reference` for the supported settings and
`i247 config show` to inspect effective operational values. Start with the
[bootstrap example](../i247.bootstrap.yaml) or a [complete project example](../examples/config/README.md).
For setup, follow [onboarding](onboarding.md). For desired values and actual
installation state, see [operational configuration](operational-config.md).

## Delivery target branch

Set `delivery.targetBranch` to a named branch to direct ordinary PRs and guarded
delivery there. With the field omitted or set to `":default"`, resolve the
current GitHub default branch. Before opening a PR, run
`i247 config delivery-target` using the selected config. The command confirms the
branch exists and prints its name for `gh pr create --base`. JSON output also
includes the observed tip SHA.

A missing named target blocks delivery. When GitHub reports the default branch
tip, the factory names that SHA as the proposed start for approved setup.
Bootstrap leaves the field absent. Set `delivery.targetBranch: dev` after the
branch exists and the active runtime supports the field.

## Issue publication limits

GitHub Issue comments contain visible event text and its final JSON marker. The
CLI checks both together against the 65,536-byte GitHub limit. Issue descriptions
carry the authored requirements. The managed installation keeps the actionable
task facts and incomplete receipts, with its own local storage limits.

## Operating policy

`policy:` accepts the keys below at factory level and under each project. Resolution
is built-in defaults, then factory values, then that project's explicitly supplied
keys. Omitted project keys inherit factory values. Unknown keys, nonpositive or
unsafe integers, case-insensitively equal task labels, and an initial CI interval above its cap are
rejected before commands run. Durations cannot exceed the Node timer maximum
(2147483647 ms). Labels are nonempty, trimmed, at most 50 characters, and cannot
contain commas or line breaks.
`briefing` (text and JSON, including decision roles) lists effective non-default
values. Durations are milliseconds, NOTES limits count raw JavaScript string
characters before trimming, and task input limits count UTF-8 bytes.

See the [configuration schema](../src/config/config.ts)
for fields, local bounds and an executable configuration example.

Capacity uses the selected configuration's timing policy and conservative GitHub
reserve. Provider and account identity come from the observation source. Successful external snapshots are shared by source identity;
each read applies its selected reuse/freshness limits. Native failure fallback
uses the selected history age and never treats last-known quota as available.
Queue-specific polling remains governed by existing `delivery.queue` settings.
Input policy respects GitHub's byte limit and the installation's storage bounds.

The clean-primary writer guard asks GitHub for the checkout repository's default
branch (`gh repo view --json defaultBranchRef`) and requires the local default
branch at its `origin/<default>` revision. Missing
repository facts fail closed. PR ancestry uses the observed PR base, which may
intentionally differ from the default branch. Briefing describes this rule without
adding a network request. No installation assumes the default is `main`.

## Configuration owners

Use `i247 config reference` for schema keys, types, defaults and operational flags,
`i247 config show` for effective operational values, and the
[commented example](../i247.bootstrap.yaml) for installation structure. The [operating-policy ADR](adr/active/operating-policy-and-protocol.md)
records the invariant boundary and deferred migration areas under #174.

## Task priorities

See [priority ranking and switches](task-verbs.md) for the current behavior and
the [schema](../src/config/config.ts) for accepted configuration.

## File-backed schedule prompts

Prompt schedules for T3, Orca and portable ADE accept exactly one of
`contents.file` and `contents.prompt` under `kind: prompt`.
Use a local UTF-8 file. Relative paths start at the configured project root,
even when the configuration file is outside the repository or the command runs
from another directory. Absolute paths such as
`/opt/i247/prompts/coordinator-tick.md` also work.

```yaml
scheduling:
  command: auto
  schedules:
    crd-tick:
      backend: t3
      owner: coordinator
      audience: [coordinator]
      interval: 15m
      contents:
        kind: prompt
        file: prompts/coordinator-tick.md
```

Contents of `prompts/coordinator-tick.md`.

```markdown
Read the board and report which tasks are ready.
Include any blockers.
```

The equivalent inline configuration uses a YAML block scalar.

```yaml
scheduling:
  command: auto
  schedules:
    crd-tick:
      backend: t3
      owner: coordinator
      audience: [coordinator]
      interval: 15m
      contents:
        kind: prompt
        prompt: |
          Read the board and report which tasks are ready.
          Include any blockers.
```

Both sources preserve interior whitespace and line breaks. The existing prompt
rules trim outer whitespace and require 1–16,000 characters after trimming.
Configuration loading validates all references before any schedule is changed.
An invalid reference reports the owning field and path.

Each CLI invocation reads the file into its configuration snapshot. Editing a
prompt file changes the effective schedule revision on the next load.
An existing backend timer keeps its registered prompt until explicitly
reconciled. The long-running i247 sensor loop reads prompt files when it
reloads the YAML or operational configuration, or restarts.

The `interval` shorthand expresses recurring timing and can replace the
explicit `timing: { kind: interval, intervalSeconds: 900 }` for this example.
Context references and sensor schedules retain their dedicated fields.

## Stalled task advice

`tasks.stall` remains the sole stall configuration key. Its `after`,
`ownReturns` and `externalReturns` thresholds activate the signal. Optional
`advice` augments that signal; `enabled: false` suppresses recommendations while
leaving base status and detection usable. With no custom rules, the signal gives
one concise action for own returns, external returns or age, in that order.

```yaml
tasks:
  stall:
    after: 1h
    ownReturns: 3
    externalReturns: 3
    advice:
      enabled: true
      rules:
        - { level: 1, metric: ageHours, at: 1, action: Identify the remaining user outcome and remove unnecessary scope. }
        - { level: 2, metric: ownReturns, at: 3, action: Inspect the recurring defect before resubmitting. }
        - { level: 2, metric: externalReturns, at: 3, action: Resolve the dependency or ownership conflict. }
        - { level: 3, metric: ageHours, at: 6, action: Ask the supervising role to resolve the remaining blocker. }
```

A rule has only `level`, `metric`, `at` and `action`. Levels are positive safe
integers; the highest matching level wins. Equal levels use the first configured
rule. Thresholds are inclusive positive finite numbers; return thresholds must
be safe integers. Duplicate metric/threshold pairs are refused. Actions are
single-line text of 1–180 characters; write one short actionable sentence.
Custom rules with no match yield no recommendation. Age rules use the existing
assignment/latest-triage window (`ageHours`); `totalAgeHours` separately preserves
elapsed age from assignment. Advice executes no intervention or task creation.
Existing scheduled audiences and role bindings control delivery; no extra timer
or literal coordinator/supervisor identity is required.

## Generated schema defaults

Refresh these values with `make docs-refresh`; `make check` verifies the block.
Values describe schema defaults, rather than installation-specific policy.

<!-- defaults:start * -->
- `capacity`: `{}`
- `capacity.github`: `{}`
- `capacity.github.graphqlReserve`: `1500`
- `capacity.github.reserve`: `1500`
- `capacity.throttle.github`: `{}`
- `capacity.throttle.github.core.thresholds[].strategy`: `"notify"`
- `capacity.throttle.github.graphql.thresholds[].strategy`: `"notify"`
- `capacity.throttle.providers`: `{}`
- `capacity.throttle.providers.*.spendCredits`: `false`
- `capacity.throttle.providers.*.windows[].thresholds[].strategy`: `"notify"`
- `ci`: `{}`
- `ci.localCheck`: `"full"`
- `ci.precedence`: `"always"`
- `ci.runners`: `1`
- `ci.staleQueuedMinutes`: `60`
- `communication`: `{}`
- `communication.intents`: `{}`
- `communication.intents.ack`: `"ack"`
- `communication.intents.act`: `"act"`
- `communication.intents.ask`: `"ask"`
- `communication.intents.declined`: `"declined"`
- `communication.intents.fyi`: `"fyi"`
- `decisions`: `"docs/adr"`
- `delivery`: `{}`
- `delivery.batch`: `{}`
- `delivery.batch.max`: `3`
- `delivery.carryCiAcrossCleanBaseMerge`: `false`
- `delivery.freshness`: `"merge-result"`
- `delivery.queue`: `{}`
- `delivery.queue.ciPollIntervalMs`: `60000`
- `delivery.queue.ciWaitTimeoutMs`: `1800000`
- `delivery.queue.commitAuthorEmail`: `"factory@i247.invalid"`
- `delivery.queue.commitAuthorName`: `"Project 24-7 factory"`
- `delivery.queue.gitTimeoutMs`: `30000`
- `delivery.queue.stateDirectory`: `".state/delivery-queue"`
- `findingClasses`: `["race","stall","status-lie","contract","env","process","safety"]`
- `github.readiness.decisions.*.carryOverOnBaseMerge`: `true`
- `github.readiness.decisions.*.guidance`: `"code-review"`
- `github.readiness.decisions.*.humanHandoff`: `false`
- `github.readiness.decisions.*.kind`: `"agent"`
- `github.readiness.decisions.*.marker`: `"Review"`
- `github.readiness.decisions.*.required`: `"any"`
- `github.readiness.decisions.*.verdicts`: `{"positive":"approve","negative":"changes"}`
- `github.readiness.decisions.*.verdicts.negative`: `"changes"`
- `github.readiness.decisions.*.verdicts.positive`: `"approve"`
- `github.readiness.delivery.batch.max`: `3`
- `github.readiness.delivery.carryCiAcrossCleanBaseMerge`: `false`
- `github.readiness.delivery.freshness`: `"merge-result"`
- `github.readiness.taskDefaults.outcomes[].requiredForDelivery`: `true`
- `github.readiness.testFixture`: `false`
- `githubReadiness.decisions.*.carryOverOnBaseMerge`: `true`
- `githubReadiness.decisions.*.guidance`: `"code-review"`
- `githubReadiness.decisions.*.humanHandoff`: `false`
- `githubReadiness.decisions.*.kind`: `"agent"`
- `githubReadiness.decisions.*.marker`: `"Review"`
- `githubReadiness.decisions.*.required`: `"any"`
- `githubReadiness.decisions.*.verdicts`: `{"positive":"approve","negative":"changes"}`
- `githubReadiness.decisions.*.verdicts.negative`: `"changes"`
- `githubReadiness.decisions.*.verdicts.positive`: `"approve"`
- `githubReadiness.delivery.batch.max`: `3`
- `githubReadiness.delivery.carryCiAcrossCleanBaseMerge`: `false`
- `githubReadiness.delivery.freshness`: `"merge-result"`
- `githubReadiness.taskDefaults.outcomes[].requiredForDelivery`: `true`
- `githubReadiness.testFixture`: `false`
- `language`: `"en"`
- `policy`: `{"ciWaitInitialMs":15000,"ciWaitMaxMs":60000,"ciWaitTimeoutMs":1800000,"capacityReuseMs":60000,"capacityFreshMs":300000,"capacityHistoryMs":3600000,"taskReadyLabel":"ready","taskWaitingLabel":"waiting","taskBacklogLabel":"backlog","decisionNotesCharacters":16000,"taskInputBytes":60000}`
- `policy.capacityFreshMs`: `300000`
- `policy.capacityHistoryMs`: `3600000`
- `policy.capacityReuseMs`: `60000`
- `policy.ciWaitInitialMs`: `15000`
- `policy.ciWaitMaxMs`: `60000`
- `policy.ciWaitTimeoutMs`: `1800000`
- `policy.decisionNotesCharacters`: `16000`
- `policy.taskBacklogLabel`: `"backlog"`
- `policy.taskInputBytes`: `60000`
- `policy.taskReadyLabel`: `"ready"`
- `policy.taskWaitingLabel`: `"waiting"`
- `priorities`: `[{"name":"critical","rank":100,"urgentMessages":true,"blocksOtherDeliveries":true,"ciPrecedence":true,"useCapacityReserve":true},{"name":"high","rank":80},{"name":"medium","rank":50},{"name":"low","rank":20}]`
- `scheduling.alias`: `"[i247 scheduler · automation]"`
- `scheduling.command`: `"auto"`
- `scheduling.schedules.*.delivery`: `"queue"`
- `scheduling.schedules.*.enabled`: `true`
- `scheduling.schedules.*.graceSeconds`: `60`
- `scheduling.schedules.*.observationMaxAgeSeconds`: `900`
- `scheduling.threads`: `{}`
- `sensors.*.audience`: `[]`
- `sensors.*.enabled`: `true`
- `sensors.*.teamAdvice.routes[].enabled`: `true`
- `sensors.*.threadObservation.workerRoles`: `[]`
- `sensors.*.thresholds`: `[]`
- `sensors.*.waitingMinutes`: `20`
- `state`: `{}`
- `state.directory`: `".i247"`
- `state.maxAreaBytes`: `16777216`
- `state.maxBytes`: `67108864`
- `state.maxFiles`: `10000`
- `state.maxHandovers`: `128`
- `tasks`: `{}`
- `tasks.driver`: `"native"`
- `tasks.stall`: `{}`
- `tasks.stall.advice.enabled`: `true`
- `tasks.stall.advice.rules`: `[]`
- `tasks.stall.afterHours`: `6`
- `tasks.stall.externalReturns`: `3`
- `tasks.stall.ownReturns`: `3`
- `tasks.types`: `["Task","Feature","Bug","Epic"]`
- `workflow.stages.*.criteria`: `[]`
- `workflow.stages.*.terminal`: `false`
- `workflow.stages.*.transitions`: `[]`
<!-- defaults:end -->

## Documentation checks

`make docs` checks README, AGENTS, the top-level Markdown guides in docs, and
YAML files in examples. The always-run organisation gate invokes it in local
quick checks, full checks and selective CI. Diagnostics name file and line.

YAML fences are config examples. For a fragment, annotate its insertion path
in the fence info, for example `yaml config=delivery`. Fragments overlay
`i247.bootstrap.yaml` and pass through the production config schema; standalone
example files must satisfy the complete schema. These checks do not access the
network or require the illustrative project's filesystem paths to exist.

Shell fences contain runnable commands: verbs, flags and required fields are
checked against the production catalog. Inline commands may describe partial syntax; their vocabulary is checked.
Complete inline invocations with an explicit `--config` also validate required fields.
Ellipses, optional brackets and alternative values explicitly denote syntax references. Continue long shell commands with a backslash. Relative Markdown links
must resolve on disk, including Markdown heading anchors; external URLs are not fetched.

Startup selectors such as `--config` may precede the i247 verb. Every invocation
in a shell chain is checked; quoted separators stay inside arguments and shell
comments are ignored. GNU Make option operands are consumed before validating
its target names. Reference-style Markdown links (full, collapsed and shortcut)
use normalized labels; their definitions, destinations and missing explicit
references are checked with file and line diagnostics. Code spans and fences
are excluded from Markdown link interpretation.

## Process entry and human contact

Optional `workflow.entry` names configured `roles` that
start the process and a descriptive `method` (for example task-new followed by
the coordinator's board pickup). Its optional `startsWith` maps task-type names
to existing stage IDs as guidance. It does not replace `workflow.initial` or
add an admission gate.

Each role may set `human: none|inform|ask`. Omission means `none`: no human
contact. `inform` permits notification without waiting; `ask` permits questions
and waiting for an answer. Notification/ask tooling must refuse `none`, and
asking requires `ask`. Integrations use `resolveHumanContact(config, roleId)`
from `src/config/human-contact.ts` with the trusted caller's role.
Briefings show the configured entry and resolved contact mode in JSON and text,
including independent decision briefings.

## Project configuration and briefing context

The live config at `i247.yaml` targets this repository. See
[operational stores and config commands](operational-config.md). For your own target, copy
`i247.bootstrap.yaml`, set its project root, GitHub repository, body writer,
CI workflow/checks and agent profiles. Pass `--config path/to/config.yaml` when
working outside its checkout. Roots resolve relative to the config file.

## Shared and role-specific context

For another repository, run `i247 init` from its root or adapt the shipped
[bootstrap template](../i247.bootstrap.yaml). Review its repository, CI, roles and
profiles for that target. Each project has its own config and state directory.
Bootstrap lists the role's commands and context; it does not claim an assignment.

Project `context` accepts optional reserved keys and named documents:

```yaml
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
See the [transport workaround](coordinator-entry.md#tool-cancellation) for
cancelled tool calls and [Communication](principles.md#communication) for
role and channel languages.

Existing localized reports select their messages and formatters from the same
catalog. The catalog trims and lowercases the language tag, then uses its primary
subtag. For example, `ru-RU` selects Russian and `en-US` selects English.
An unregistered language falls back to English for both messages and formatting.

Supervisor startup and operating guidance comes from
`i247 briefing --role supervisor`.
Optional `tasks.maxActive` (positive integer)
and `featureFreeze` (boolean) declare owner policy for that briefing; omitted
values remain unknown. They guide supervision and do not add assignment enforcement.
The [supervisor briefing decision](adr/active/supervisor-briefing-owns-startup-and-supervision-guidance.md)
records the single source and delivery requirement.

## Role candidates

The built-in account or quota observers cover Codex, Claude, OpenCode and Kimi.
For other providers, `i247 config check --bindings` can use the enabled agent CLI
inventory from a verified Orca caller. An installed provider such as Gemini is
reported as unobserved and its quota stays unknown. An absent entry in a complete
inventory is reported separately from an incomplete or failed inventory. Orca
must explicitly report that launch-time model selection is unsupported before
the check reports that constraint. Verify the provider CLI, account and
effective model in the target ADE for providers without i247 observations.

Roles may declare `candidates` as ordered IDs from `profiles`. Each profile holds
the exact provider, model, optional effort and provider options passed to the launch
hint; omitted effort stays absent. Unknown profile IDs fail configuration validation.
Using the profiles defined in [the example](../i247.bootstrap.yaml):

```yaml config=roles.implementer
candidates:
  - gpt-6-1-sol-high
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

## Inspecting the effective configuration

Use `i247 <verb> --help` / `--schema` for commands.
`i247 config reference --format text|md` renders a compact configuration
reference from the current schema; `i247 config show` shows
effective operational values. See the [commented example](../i247.bootstrap.yaml),
[config schema](../src/config/config.ts) and [workflow](../.github/workflows/check.yml).
Generated reference documents are not committed or generated during delivery.

### Task section headings

`github.readiness.taskSections` sets four unique heading names in
order: problem/goal, in scope, out of scope, acceptance criteria. Omit it for the
English task template. Artifact `language` does not select heading names.
Creation, editing/adoption, AC evidence publication and readiness use this setting.
English task input remains accepted and is rendered with the configured names.
For example:

`taskSections: ['Проблема / цель', 'В рамках', 'Вне рамок', 'Критерии готовности']`

Use names without `##`. Adoption selects these sections and preserves their text;
a body without the configured sections is refused with the expected headings.
`i247 config reference` documents the schema and bounds.

### Host CPU measurements

The `host-load` observation keeps `load5` (five-minute OS load average) and
`cpus` (logical CPU count) separate from `cpuPercent` (0–100 percent busy CPU).
CPU utilization is the non-idle fraction of OS CPU counter deltas across
`cpuIntervalMs` milliseconds, averaged across logical CPUs. It works with
supported Node OS counters on Linux, macOS and Windows; Windows load is unknown.
One previous snapshot is retained in the account cache (`host-cpu.json`), so
normal CLI/scheduled observations supply the interval without sleeping or extra
audience probes. First, missing, invalid, reset, changed-CPU or unreadable samples
produce null CPU values. Cache write failure also leaves CPU unknown.

Sensor thresholds remain typed `{path: string, above: number}` entries; paths
select the measured field and crossings use strict `>`. For example,
`{path: cpuPercent, above: 90}` observes utilization above 90 percent over the
reported interval. This example activates no default threshold or restriction.
Existing `load5` thresholds retain load units and a five-minute window; the local
check continues to use only configured `load5` thresholds. Null fields do not
cross thresholds. Agent and human briefs reuse the structured observation.

The same `host-load` observation includes `disk` for the selected project's root:
`path`, ISO `observedAt`, `availableBytes` (`bavail × bsize`), `totalBytes`
(`blocks × bsize`), and `availablePercent` (`100 × bavail / blocks`). Bytes use
explicit B units; percent describes space available to the current process,
including filesystem reservation rules, rather than `bfree` space reserved for
other users. This is an instantaneous filesystem stat, shared by threshold and
agent/human renderers; it does not scan files or run `du`. Unsupported/error,
zero-size or invalid filesystem counters remain null. For example, a generic
`{path: disk.availablePercent, above: 90}` threshold observes more than 90%
available; `above` keeps its existing direction (it is not a low-space rule).
No disk threshold, restriction, deletion or cleanup is enabled by this change.
Standalone local load admission still selects only `load5`, without a disk stat.

### GitHub App identity

The normal GitHub CLI authentication remains the default. To use an installation
token for factory writes, move the full `githubReadiness` block to
`github.readiness` and add `github.identity.bot`. A project YAML accepts
either readiness form. Preserve its repository, gh `bodyWriter`, checks,
decision rules and other readiness settings.

```text
github:
  identity:
    bot:
      appId: "env:I247_GITHUB_APP_ID"
      installationId: "env:I247_GITHUB_APP_INSTALLATION_ID"
      privateKeyRef: "env:I247_GITHUB_APP_PRIVATE_KEY"
  readiness:
    # Move the project's existing readiness fields here.
    repository: example/warehouse
    bodyWriter: warehouse-maintainer
    requiredChecks: [check]
    trustedApprovers: [warehouse-maintainer]
```

App and installation IDs can also be positive YAML integers. A private key
always uses an environment reference. Install the App on the target repository
with permissions for the operations it will perform. The trusted runtime
verifies the configured installation, requests a short-lived token scoped to
the selected repository, and verifies access before running the command.

Copy `.env.example` to an ignored `.env` or to a private name outside the
repository. Run `chmod 600 /path/to/private.env`, uncomment the four assignments
and substitute the installation's values. Put the PEM in a quoted multiline
value. Select that file when invoking the installed runtime:

```sh
I247_ENV_FILE=/path/to/private.env i247 task-new --config /path/to/i247.yaml \
  --role coordinator --session ACTUAL_THREAD --title "Example" \
  --input-file /path/to/task.md --state backlog
```

A launcher can instead export those variables for the single invocation.
Variables in the process environment override values in the selected file.
Each project can use the same variable names with its own file and
installation. Configure separate Apps or install the same App on the target
repositories. The runtime reads a dotenv file only when `I247_ENV_FILE` names it.
Use ordinary `gh pr create` for the personal workflow. An assigned worker can
use `i247 pr-create --issue N --head BRANCH --title TITLE` with its role, session
and config after `task-start` and pushing the feature branch.

Finish or reconcile pending publications with their original GitHub identity
before handing a resource to another writer. Preserve the current i247
assignment and session or use the normal release and reassignment commands.
Completed evidence retains its author and candidate. Keep one active writer
per resource or pending publication and use the same installation state.
Local locks coordinate cooperating processes on one host. Coordinate
ownership explicitly across machines before permitting a write.

### Trusted READY intake

Set `github.readiness.trustedApprovers` (legacy `githubReadiness.trustedApprovers`) to a non-empty list of GitHub logins
to require a trusted application of the configured READY label after the
latest issue edit. Assignment refuses absent, stale or unverified evidence.
Reapply READY after preparing the final issue requirements. READY operations,
including creation with resolved dependencies, use the ordinary gh identity.
The authenticated login must appear in the configured list before READY is
applied. Omitting the list preserves normal admission without actor or
freshness checks.

For open, unassigned issues, use `i247 task-status --issue N` and
`i247 board` to see admission blockers and who can resolve each one. For
example, with the labels driver, a task editor adds the configured type label
such as `type:Task`. After final edits and dependency closure, a trusted
approver replaces the backlog label with READY on GitHub. If READY is already
present with stale or untrusted evidence, the approver removes and reapplies
it after the final edit. `task-edit --state auto` can leave an issue untriaged
when approval is required.

Use `i247 task-edit --state backlog --dry-run` with the applicable role,
session and issue selectors to preview removal of READY and any loss of
verified approval. The actual edit reports the same warning.

To notify SUP of changes to the unapproved READY list, enable
`sensors.ready-intake` with `audience: [supervisor]`. Select
`ready-intake` as the sole sensor in a supervisor schedule with
`contents.condition: changed`. The snapshot is a sorted list of issue numbers
so repeated observations of the same list stay quiet.

## Role placement and duration migration

Place `placement: standalone` or `placement: delegate` under each role.
Delegates require `parent` naming a configured role. Keep
`topology.entrypoint` as the cold-start selector. Existing files with
`topology.actors` still load. Move the actor fields together and remove
`topology.actors` when converting a file.

Use unit-bearing values such as `policy.ciWaitInitial: 15s`,
`tasks.stall.after: 1h` and `verification.quick.timeout: 20m`. Supported
suffixes are `ms`, `s`, `m`, `h` and `d`. Previous numeric fields still
load in their original units. Supply one spelling per field. Schedule timing accepts `timing: {kind: interval, interval: 15m}`.
Legacy `intervalSeconds: 900` produces the same timing. Schedule intervals
resolve to whole seconds within the configured limits.

| Timer owner | Content kinds | Run settings and destination |
| --- | --- | --- |
| `t3` | `prompt`, `context` | Native T3 timer settings and bound T3 sessions. Context references render as text. |
| `orca` | `prompt` | One verified local bot chat with its existing agent settings. Each supported interval maps to one UTC cron trigger. |
| `i247` | `sensors` | Configured sensors, `changed` or `threshold`, and digest options. The recipient can be bound in T3 or Orca. |

Orca accepts whole-minute intervals that divide an hour, whole-hour intervals
that divide a day, and a one-week interval. These YAML entries show the
backend and timing fields of individual schedules.

| Schedule fields | Native UTC cron | Runs |
| --- | --- | --- |
| `{backend: orca, timing: {kind: interval, interval: 15m}}` | `*/15 * * * *` | Every 15 minutes |
| `{backend: orca, timing: {kind: interval, interval: 2h}}` | `0 */2 * * *` | Every two hours on the hour, starting at midnight UTC |
| `{backend: orca, timing: {kind: interval, interval: 1d}}` | `0 0 * * *` | Daily at midnight UTC |
| `{backend: orca, timing: {kind: interval, interval: 7d}}` | `0 0 * * 1` | Mondays at midnight UTC |

The interval converter rejects
`{backend: orca, timing: {kind: interval, interval: 3d}}` because a fixed
three-day cadence cannot be expressed by one UTC cron trigger. Orca RRULE
triggers also lack support for interval multipliers.

Validate the proposed YAML on a copy with `i247 config check --config PATH`.
Retain the previous YAML for rollback to an older runtime. The loader preserves
the source file. Permanent chat addresses are resolved from installation state.
Workflow stages describe the role route. Assignment, ownership and exact-revision
delivery checks protect shared resources at the command boundaries.

### Orca role sessions

Register Orca sessions in installation state using the selected project config.
A supervised worker's launch handoff should identify that config, repository,
role, issue, work cycle and exact revision. Follow the repository setup policy
and report any denied setup before proceeding. Existing configured T3 thread
pins retain their meaning. See the [session binding contract](interfaces.md#ade-session-bindings)
for the placement receipt and recovery steps.

### Profile selectors and effective settings

Keep the desired selector in `profiles`; an operation can resolve it to an exact
account in the selected ADE and environment. An exact observed account remains the
target even if it is signed out. If two accounts advertise the same alias, inspect
both instance IDs and select the intended account before acting on that alias.
Inspect and preserve any existing binding before selecting a different instance.

Omitting effort leaves it unconstrained. When effort is requested, the effective
host value must be observed to verify it. An explicit boolean option such as
`false` is a requested value. Supported settings and their wire representation
depend on the ADE and model. The existing T3 portable schedule path uses exact
instance IDs and its existing mapped settings.

If the bindings check exits nonzero, continue independent setup work such as
checking repository policy, available roles and routes. Inspect incomplete evidence
for the same target and defer only actions that require it. Missing quota telemetry
leaves usage unknown under the existing quota policy. For a signed-out account or
unsupported operation, identify the affected role and inspect supported alternatives
before asking for the required authorization or choice.
