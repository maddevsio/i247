# Schedules and observed backend state

One configuration declares native T3 and Orca prompt timers and i247 sensor
digests. Use actual backend observations to verify the installed timer or running
process. The T3 and Orca timers dispatch prompts. The existing i247 foreground
loop owns sensor passes.
Agents act on observed facts; missing observations remain unknown.

Configure one trial first. Add `scheduling` at the root of the selected single-project config:

```yaml
scheduling:
  command: auto
  alias: '[i247 scheduler · automation]'
  schedules:
    quotas:
      backend: i247
      owner: coordinator
      enabled: true
      delivery: queue
      steerWhen: urgent
      timing: { kind: interval, interval: 5m }
      audience: [supervisor, coordinator]
      contents:
        kind: sensors
        sensors: [capacity]
        condition: changed
```

Register the existing audience threads in installation state with `state bind`
after explicit initialization (see [installation state](operational-config.md)).
Use the audience names as keys, such as `supervisor` and `coordinator`, and record
actual thread IDs with source provenance. Optional `scheduling.threads` values
are deliberate config pins; they take precedence and report mismatches.

## Inventory, actual receipts and T3 wake-ups

Read the configured backends through the same inventory:

```sh
i247 schedule status --config /absolute/factory.yaml --format json
```

Status reports the installation ID, current desired revision, owner and audience
bindings, actual backend receipts and reconciliation reasons. Text output includes
the T3 model input and manual host procedure. Missing, stale, unavailable or
unresolved observations never establish healthy scheduling. Verified disabled
receipts remain in history; unknown retirement does not authorize a replacement.

A T3 declaration uses `backend: t3`, an explicit owner and audience, and
`contents: { kind: prompt, prompt: ... }` or
`contents: { kind: context, reference: ... }` with a configured context key.
Recurring timing is `kind: interval` with a duration such as `interval: 5m` (at least 60 seconds for T3);
one-shot timing is `kind: once` with an ISO `at` timestamp.
The owner manages intent; the audience identifies recipients, not new authority.

For a supervisor wake-up, use the current supervision context and outstanding
obligations. A coordinator wake-up should inspect current assignments and the
next admitted action. Neither prompt grants permission to create work or bypass
STOP. Use diagnostics to compare a declaration with the live T3 recipient and
schedule. Ordinary bootstrap diagnostics perform this check after verifying the
standalone sessions. To inspect one schedule directly, use its configured ID.

```sh
i247 diagnostics --config /absolute/factory.yaml --id coordinator-tick
i247 schedule apply --config /absolute/factory.yaml --id coordinator-tick --role coordinator --session actual-coordinator-thread
```

The declaration's owner must have `config.operational` and use its current bound
session with a released writer. Apply reuses a match, enables a matching paused
task by ID, or creates an absent task using the configured prompt and the
recipient's observed T3 project and execution settings. The audience must
resolve to one existing T3 thread. Diagnostics identifies duplicate tasks and
mismatches and provides the desired parameters. Correct drift by the existing
ID before applying.

Every write is followed by a fresh T3 readback. If a reply is lost, the command
reports success only when the expected task is observed in the same T3 environment.
A later attempt starts with a fresh observation. Creation uses a stable T3
command ID for the same desired parameters.

The installation inventory retains explicitly registered observations. To record
a verified readback there, use the existing receipt input.

```sh
i247 schedule bind --config /absolute/factory.yaml --role coordinator --session actual-coordinator-thread --input-file /absolute/actual-receipt.json
```

The receipt contains `installationId`, `scheduleId`, `backend`, actual
`schedulerId` (host task ID or positive i247 PID), `observedAt` and `source`,
`availability`, observed `enabled` and `nextRunAt`, `ownerSession`, actual
`recipients` by role, `acceptedRevision`, observed `timing` and `contents`.
Unknown nullable facts stay null; never copy desired values as consumption proof.
T3 contents record the actual prompt, including resolved context when applicable.
Optional `lastAttempt`, `completedAt` and `obligationId` describe observed outcomes
or an existing obligation. Binding requires the schedule owner or configured
coordinator with operational permission and its current session binding. A repeat
of the same receipt is idempotent; an older or foreign-installation receipt is refused.
Binding creates, enables, restarts and cancels no task or process.

The supervisor owns supported live adoption after delivery. A feature config,
manual plan, successful check or published receipt alone does not prove installed
cadence, model consumption or receipt of a natural digest.

## Sensor passes and STOP

`condition: changed` sends the first observation and later changed sensor data.
Comparison uses whole percentage points and omits GitHub quota counts. A provider
unknown is ignored for comparison while its last known observation is within
`policy.capacityFreshMs` (five minutes by default); repeated unknowns do not extend
that period. Delivered messages always show the current observation, including
unknown capacity.
`condition: threshold` sends on entering act-now (including an initially crossed
threshold), stays silent while crossed, and rearms after a below-threshold
observation. Sensor thresholds and audience filters are the same as `i247 sense`.
No message is sent when all selected sensors are filtered or disabled. The
interval is the minimum between observations, not an internal timer.

The sensor loop never executes T3 prompts. Disabled declarations do not acquire
sensor work. Ordinary persisted STOP prevents dispatch. Its only exception is an
explicitly bound, still-pending mandatory i247 one-shot for the current process,
installation, revision and recipient bindings; a desired one-shot alone grants no
exception. Recovery or maintenance still blocks it. Dry-run leaves core receipts
and delivery memory unchanged. Successful reminder delivery does not resolve an
external loan or remove its pending obligation. Durable one-shot completion
prevents replay after digest-cache loss; a completed loan is not reactivated.

Run `i247 schedule run --config /absolute/factory.yaml
--dry-run --format json` first. Dry-run prints the proposed digests and
leaves observation/delivery state unchanged. Then run without `--dry-run`.
The configurable `alias` prefixes each digest; its default is `[i247 scheduler · automation]`.
The message also names the project and schedule.
`delivery` defaults to `queue`. Set `delivery: steer` to request mid-turn
delivery. `steerWhen: urgent` restricts steering to explicit act-now results
and observed capacity quota breaches. With an active turn on a known queue-only
backend, the adapter queues the digest with `URGENT:` and prints a notice.

The Orchestrator V2 adapter submits `message.dispatch` to existing T3 threads.
When a digest for the same schedule and thread is pending, it uses
`queued-run.edit` to update that run if the text changed. A valid sequence
acknowledges the command. The next eligible digest can queue after the pending
run starts. Coalescing identifies digests by a scheduler-issued message ID.
Let any digests queued by an older release drain before cutover.
See the [T3 server adapter decision](adr/active/prefer-t3-server-adapter.md).

Start the foreground scheduler directly with the installed CLI:

```sh
i247 schedule loop --config /absolute/factory.yaml
```

It runs a pass immediately, then every 60 seconds by default. `--tick-seconds`
accepts whole seconds from 1 to 999999. Each schedule still enforces its own
minimum interval. Passes never overlap; a pass longer than the tick is followed
by the next pass immediately. Ctrl+C / SIGTERM finishes the active pass, records
the loop's own receipts as inactive and releases the lock. Run the same command
again to restart with fresh receipts and the existing execution and digest history.
Observation failures are logged to stderr and the loop continues on its next
tick. If a T3 dispatch was attempted and its acknowledgement is missing,
inspect the recipient queue and chat. The loop can send a newly triggered
digest on a later interval and keeps an unresolved one-shot pending. Other
delivery drivers retain their configured retry behavior. `--dry-run` can also
be used with the loop.

The OS lock at `.state/schedule-loop.lock` in the primary installation directory
excludes other local loop and one-pass writers. It releases on clean exit or
termination, including SIGKILL. The file stays in place so all local contenders
lock the same inode. Linux and WSL use `flock`. macOS uses the system Perl flock
binding. Separate installations or hosts can duplicate delivery when configured
to serve the same schedules. All T3 recipients must be reachable through the
local runtime selected by `T3CODE_HOME`. `scheduling.command` still configures
the T3 CLI used by observations and configuration notices. Use `auto` or omit
`command` to use standard T3 resolution when needed. Delivery follows each
recipient's registered ADE binding.

`i247 schedule status` shows one summary for the built-in scheduler. A stopped
loop, confirmed settings mismatch, or shared incident appears with its next
action in that block. Only failed individual executions or deliveries are
listed there. The briefing shows the shared hint to the configured
`sensors.schedule-health.audience`. Shared incidents stay out of automated
schedule-health notifications. Use JSON status for per-schedule receipts.

Bare `t3`, `codex` and `claude` commands resolve from PATH first, then the standard
T3 directory (`~/.t3/bin/t3`), `~/.local/bin`, npm's configured prefix
(`npm_config_prefix` / `NPM_CONFIG_PREFIX`, default `~/.npm-global`), and the
running Node executable's directory. npm prefixes support both `bin` and root
executable layouts. Native Codex capacity collection uses the same resolver.
An explicit path or argv override remains authoritative.

Use absolute executable paths for other `scheduling.command` and sensor `command`
arrays. Locate them in your authenticated interactive
shell (`command -v t3`, `command -v node`; PowerShell: `Get-Command t3,node`).
For a Node CLI, use `["/absolute/node", "/absolute/cli.mjs"]`; on Windows use
`["C:/Program Files/nodejs/node.exe", "C:/absolute/cli.mjs"]` instead of a shell
`.cmd` shim. This keeps child execution independent of the service's PATH and
shell profiles. Run under the same user with authenticated provider CLIs and
preserve that user's HOME/USERPROFILE. Commands run directly without a shell.

Keep-alive examples (replace absolute paths and create log directories first):

- Linux: `systemd-run --user --unit=i247-schedule --property=Restart=on-failure /absolute/node /absolute/runtime/bin/i247 schedule loop --config /absolute/factory.yaml`.
  This transient unit lasts until reboot; for login startup put the same ExecStart
  and Restart in a user service and enable it with `systemctl --user enable --now i247-schedule`.
- macOS: `launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/local.i247.schedule.plist`.
  Create that plist with Label `local.i247.schedule`, ProgramArguments containing
  the absolute Node path, stable `/absolute/runtime/bin/i247` path, `schedule`, `loop`, `--config`, config
  path. Set RunAtLoad and KeepAlive to true and
  StandardOutPath / StandardErrorPath to absolute log paths.

These use OS supervision only; i247 installs no service. Stop/disable the prior
cron or OS timer before starting the loop. `schedule run` remains available for
one pass, exits nonzero on failure, and refuses `--tick-seconds`.

Use the installed runtime's stable launcher in the supervisor or timer. When
`i247 update` switches to a different verified SHA, a loop started on the
previous active runtime finishes its in-flight pass, releases the scheduler
lock, and exits non-zero. A supervisor configured to restart on failure
relaunches it through the same stable path. For loops predating runtime
observations, restart the existing service once, for example with
`systemctl --user restart i247-schedule`. Verify the new SHA and a successful
pass with `i247 schedule status --format json`. The update prints its activation
result and a separate follow-up summary for the selected installation.

Source-checkout builds report their startup build SHA when available. Moving
the checkout has no installed runtime pointer for the loop to verify. Restart
that service manually after moving its checkout, or configure it to use the
installed runtime's stable launcher. A pass error alone remains retryable.
Status reports consecutive failures and the last error even when managed
state cannot be read. The loop records these process-bound observations in
the project's ignored `.state/schedule-loop-observation.json`.

For externally invoked schedules, the update can use an observed absolute
`invocation.launcher` in the schedule receipt. An optional
`invocation.lastAttemptSha` identifies the source SHA of that receipt's last
attempt. Supply those values only when established by the actual runner or
backend. A stable path can select the new runtime on its next tick. A release
path pinned to old code needs an authorized timer change and a verified next
pass. Inspect the existing timer and its receipts if the launcher or outcome
is unavailable.

Actual backend/process receipts live in the installation's existing bounded
`state.json` under `state.directory`. The runner records its actual PID, accepted
revision, cadence, recipients, next run and attempt outcome. Historical process
receipts and revision acknowledgements do not control lock admission.
Digest comparison and send memory remain in the project's ignored
`.state/schedule.json`. A completed observation prevents repeated unchanged
digests, including after process restart. The runner persists send intent before
delivery and marks a T3 dispatch unconfirmed before submitting its frame. A
failure before dispatch or a matching authorization denial can be retried on
the next due pass. An unconfirmed dispatch remains in digest memory across
reconnects and restarts.

## i247 deployment

The tracked `i247.yaml` declares a supervisor digest every 900 seconds and a
coordinator digest every 300 seconds. Both send when their selected observations
change. Both include queue pressure from their existing thread observations.
`sensors.thread-observation.threadObservation.queueWarningAt` starts at five
pending messages per recipient. A complete observation at or above that count
adds a delivery advisory, which clears once the observed count drops below it.

From the deployed checkout, verify before enabling delivery:

```sh
bin/i247 config check
bin/i247 sense --sensor coordinator-turn-rate --role supervisor
bin/i247 schedule run --dry-run --format json
```

Inspect `schedule status` and the actual existing scheduler before adoption.
The supervisor reconciles the current runtime and records actual backend receipts;
do not introduce a second loop, cron entry or independent task inventory.
The tracked `schedule-health` sensor uses the same status projection and natural
digest path. Its `unknown` and `actionable` numeric thresholds route to supervisor
and coordinator; workers are excluded by the configured audience.

A dry run renders due digests using the same audience and threshold rules as
the scheduler. A focused dry run can show timing, acquisition diagnostics and
why the digest would be sent or suppressed.


## Upgrade from a configuration with startup-friction

Remove any operational overrides under `sensors.startup-friction` first.
Then remove the `sensors.startup-friction` entry and its references from sensor
schedules such as `scheduling.schedules.act-now.contents.sensors`.
Keep the other sensor entries, schedule settings and
installation state. If a custom schedule selected only the retired sensor,
remove that declaration because a sensor schedule needs at least one sensor.

Validate the edited configuration with `i247 config check`. Follow the existing
[configuration adoption procedure](operational-config.md) and verify the installed
CLI and effective configuration after adoption. Let active CI runs finish with
their captured configuration.

## Sensor observations and configuration

`i247 sense [--sensor capacity|board|conflicts]` observes sensors
in compact text (one section per sensor) or `--format json`. An all-sensor read
starts independent observations with a 10-second budget each; slow readers return
`pending/slow` with unknown act-now state. Built-ins reuse capacity, readiness board
and conflict hotspot readers. Board observes recent workflow runs once for all PRs;
CI outside that bounded observation remains unknown and points to `ci-status`. The board sensor aggregates that snapshot without additional per-task reads:
`tasks`, `actionable`, `openPrs` (including unlinked PRs), counts in `stages`,
and `ready`, `waiting`, `backlog` counts using configured state labels. Stage
counts and label counts overlap; unknown stages are not inferred.
Each result includes its output schema, observation time, data,
`actNow` and crossed thresholds. Unknown capacity remains unknown.

Configure `sensors` by ID. Most omitted built-ins are enabled; `schedule-health`
and `thread-observation` require explicit enablement. `enabled: false` disables
a sensor. `audience` selects interested roles (`--role` filters the
report); an empty audience includes everyone. Additional IDs require `command`,
an argv array executed without a shell in the project root. Commands must print
a JSON object and finish within 30 seconds. Threshold `path` uses dot-separated
fields (including array indexes); `above` signals only for a numeric value strictly
above the configured bound. Missing or nonnumeric values do not signal.

```yaml
sensors:
  conflicts:
    thresholds: [{path: files.0.count, above: 2}]
    audience: [supervisor, coordinator]
  workload:
    command: [node, scripts/workload.mjs]
    thresholds: [{path: active, above: 4}]
```

`i247 schedule run [--dry-run]` performs one configured sensor
observation/delivery pass. External timers own cadence; T3 ticks remain
self-reminders and wake-ups. Use `i247 schedule loop` for a foreground scheduler (60 s tick). See [the cross-platform startup and recovery guide](external-schedules.md).

### Delivery and coordination sensors

| Sensor | Observation |
| --- | --- |
| `lead-time` | Uses managed execution start, recorded delivered-head decisions or successful required checks, and merge time. |
| `delivery-waste` | Uses retained delivery and decision records and candidate runs in its configured `windowDays`. An observed base change alone does not establish why a run was dispatched. |
| `coordinator-turn-rate` | Uses the observed planning thread. When T3 supplies the thread's creation time and run count, the brief labels the rate over the thread's lifetime. |
| `message-load` | Samples recent inbound messages for configured intent headers and repeated publication notices. Missing T3 timestamps leave the hourly rate unknown. |
| `ci-times` | Reads identity-bound check timings. [CI timing sensor](ci-brief.md#ci-timing-sensor) |

Sensor bounds, thresholds and audiences apply through `i247 sense` and the
configured schedules. Incomplete evidence remains unknown.

## Action-time host load

Any sensor can opt into CLI notices with `at`; omitted lists produce no notice.
Notices go to stderr, including with JSON output, and never refuse the action.
Role audience and enablement filters still apply. Sensors with `at` use notices
instead of the legacy board/briefing threshold alerts, avoiding a second reading. Failed readings print unavailable.

```yaml
sensors:
  host-load:
    at: [task-assign, board]
    thresholds: [{ path: load5, above: 10 }]
```

The built-in `host-load` reads `os.loadavg()` once per observation and reports the
five-minute load alongside the CPU count: `host load 15.1 / 8 CPU (above 10)`.
The threshold compares raw `load5`; CPU count provides context rather than a divisor.
Windows readings are unknown. The coordinator decides how to act on the notice.
List `host-load` in a schedule's `sensors` to deliver the identical brief and
threshold result in a digest; `condition: threshold` sends on a rising crossing.
`i247 config reference` documents the validated `at` and threshold fields.
### Flow digest

The `flow` built-in reuses a board snapshot. Configure `sensors.flow`
and a coordinator schedule with `sensors: [flow]` and `condition: threshold`.
`waitingMinutes` (default 20) applies to green decision waits, decided PRs and
ready unassigned tasks. Count thresholds use `greenWaiting`, `decidedWaiting`
and `readyWaiting`; the latter counts only when implementer slots are free.
These waiting-age and count settings are schema-validated operational keys,
for example `config set --key sensors.flow.waitingMinutes --value 10`.

Decision stages come from workflow decision owners. Active current-cycle
assignments suppress unassigned-decision alerts. Waiting age starts at the later
of successful CI's update and recorded decisions; ready-task age uses the issue
update. Missing timestamps do not establish a wait. Free implementer slots use
`supervision.maxActiveImplementers` less active submission-role assignments;
an absent ceiling remains unknown. Runner slots are configured `ci.runners`
less distinct in-progress jobs in the board, clamped at zero. This is board
occupancy, not an observation of runner health or unrelated workflows.
`flowFacts` remains the pure snapshot projection. The factory also configures
`at: [task-assign, board]` for flow, using the generic advisory notice mechanism.

## Inspect the local T3 runtime

```sh
./bin/i247.mjs observe-orchestration --format json
./bin/i247.mjs observe-orchestration --thread '<actual T3 thread ID>' --format json
```

The probe discovers the running T3 Desktop server through
`$T3CODE_HOME/userdata/server-runtime.json` (default `~/.t3`) and checks its
environment descriptor for Orchestrator V2. It uses the native `t3` executable
(`T3CODE_CLI_PATH` when set) to issue and revoke a two-minute bearer session
scoped to `orchestration:read`. The probe uses the session in memory and requests
a single-use WebSocket ticket for the schedule subscription. If revocation fails,
the session expires at its original deadline.

On T3 0.1.11 the schedule read uses the initial snapshot from
`scheduledTasks.subscribe` and includes task IDs, recipient threads, timing,
timezone, prompts and enabled state. The queue read uses the bounded HTTP thread
projection, which retains the full run list. It reports runs with queued status
in queue order, including their request time and whether T3 holds the run.

For recipients resolved by the configured thread-observation sensor, run
`i247 sense --sensor thread-observation`. It reports the total from that same
projection, including held runs. Active turns and runtime approval or answer
requests are separate signals. A failed queue read leaves the total unknown,
while CLI thread metadata remains available if its read succeeded.
The worker reserves time to return partial observations. Queue session cleanup
uses the queue read's deadline, and its token expires on the original TTL.
At zero freshness, the sensor reports same-cycle runtime and queue receipts at
their respective observation times. Retained provider telemetry still has to
meet its configured age limit.

Use QUEUE for routine messages. The recipient's observed execution can help
decide whether the active turn needs an urgent task action. In that case the
configured urgent priorities and action intent determine whether to consider
STEER. The operator chooses the mode. See the overlapping urgency and delivery
proposal in [#590](https://github.com/maddevsio/i247/issues/590).

A successful read can return an empty list. Discovery, protocol, authentication,
missing thread and disconnected transport failures exit with a diagnostic.
Requests and subprocesses have timeouts. Run the same command again after
reconnecting to obtain a new observation.

## Local Orca bot chat timers and digests

Use the registered local Orca 1.4.311 CLI and an explicitly bound role. The
exact bot chat timer uses the chat's agent and settings. Configure one owner
per schedule. The owner can be a different role from the recipient.

```yaml
scheduling:
  command: auto
  schedules:
    native-bot-test:
      backend: orca
      owner: supervisor
      audience: [supervisor]
      timing: {kind: interval, interval: 5m}
      contents: {kind: prompt, prompt: "Run the supervisor pass."}
    supervisor-feed:
      backend: i247
      owner: coordinator
      audience: [supervisor]
      timing: {kind: interval, interval: 15m}
      contents: {kind: sensors, sensors: [schedule-health], condition: changed}
```

Use an existing configured sensor in place of `schedule-health` when needed.
Orca intervals use UTC slots. Five minutes maps to `*/5 * * * *` and one hour
maps to `0 * * * *`. Orca can also use a single UTC cron trigger for whole
hours that divide a day or for a weekly cadence. For example, `120m`
maps to `0 */2 * * *`. For elapsed intervals such as `1h30m`, `56h`,
and `3d`, use an ADE with a native elapsed interval, such as T3 Code.
Orca's RRULE subset has no interval multipliers. UTC elapsed intervals
and named-zone wall-clock triggers have different daylight-saving behavior.
Existing `intervalSeconds` declarations continue to load. Supply one timing spelling.

Set `ORCA_CLI` as described in the [Orca setup instructions](../README.md).

List the open bot chats with `"$ORCA_CLI" bot chats --bot BOT --environment local
--json`. Verify the exact chat ID and record the recipient using the
[Orca role binding procedure](configuration.md#orca-role-sessions). A closed chat
requires explicit recovery of the binding. An existing T3 pin must be resolved
before changing the recipient backend.

Set `ORCA_CLI_COMMAND` to the absolute path of the registered local Orca CLI
when applying from a host with multiple Orca executables. Apply verifies host
readback through that executable and pins its absolute path in the scheduled
precheck. If the executable moves or the saved precheck differs, keep the same
timer disabled, correct its precheck by ID, and apply again to record the pin
before enabling.

Run `i247 schedule apply --config PATH --id native-bot-test --role supervisor
--session OWNER_SESSION` from the installed launcher. Apply uses
`"$ORCA_CLI" automations create --disabled --bot BOT --runs-in chat:CHAT_ID`
with the configured prompt, UTC cadence and scheduled admission command.
It checks `automations show` before enabling by ID. After an interrupted create,
repeat apply only after checking `automations list` for the exact managed name
and `automations show ID` for the matching target, prompt, cadence and precheck.
Multiple matches require operator reconciliation by ID.

Use `i247 schedule status --config PATH` to obtain the automation ID, target,
next run and last natural firing. Inspect `"$ORCA_CLI" automations runs --id ID
--environment local --json` for the scheduled run ID, chat session and outcome.
Confirm the prompt and completed response in that chat. Without correlated chat
evidence the role turn is unknown. Orca's direct **Run now** bypasses precheck
and is an operator override. Use natural scheduled firings for proof.

For pause, set `enabled: false` and apply. Apply also reconciles STOP by
disabling the observed timer by ID. The native scheduled precheck checks the
selected installation and current STOP, owner and target before admission.
Verify the disabled readback and drain previously admitted runs before
retirement. If configuration already names a replacement backend, restore the
prior declaration long enough for its owner to apply the disable and record the
retired receipt before selecting the replacement. A replacement for a T3 timer
requires live confirmation that the old timer is disabled and its original
continuation thread has drained. Missing or ambiguous T3 evidence holds the
replacement. Native apply shares the local
scheduler writer lock. If a foreground loop holds it, stop that loop cleanly
before applying, then restart the same loop. To resume, clear STOP under the
normal installation procedure,
enable the declaration and apply again. After restart, inspect the same
automation ID and binding before resuming. If the timer or chat is unavailable,
retain the prior identity and reconcile it before adopting a replacement.

For the digest, run the existing `i247 schedule loop --config PATH` and inspect
the schedule outcome. The loop evaluates sensors and sends only when the
condition matches. Orca delivery saves the request ID when available. Use
`"$ORCA_CLI" agent wait REQUEST_ID --timeout 1 --environment local --json` to inspect
the admitted turn. Unresolved requests hold the schedule even if an audience
role is removed or renamed. After reconciliation, a renamed role targeting the
same Orca chat retains the prior comparison so an unchanged digest stays quiet. If the
send response omitted the request ID, inspect the original chat and preserve
the unknown intent instead of automatically resending. Pause the digest via
`enabled: false` or installation STOP, and restart the same configured loop to
resume. Keep the existing schedule cache for delivery recovery.

Workspace automations for ordinary chats are operator-managed. Follow
[Orca startup](onboarding.md#start-standalone-roles-in-orca) for the existing
workspace, exact profile, cadence and setup prompts. The startup Chat + Reuse
and profile repair blocks expect compatibility with Orca Desktop 1.4.312 and
newer, subject to runtime checks. A known older version emits a warning on
stderr and continues. Missing or unrecognized versions also proceed to the
runtime checks. Use **Open in → Chat** and **Reuse session** on the same
disabled automation, then read back both settings before
the discovery run. The automation starts its own chat. After binding, verify
two working-prompt turns with distinct run IDs on the same automation and
native chat, including a natural tick. Recheck the same IDs after startup
restarts. The
managed native apply path above continues to target an exact existing bot chat.

### Calendar schedules

Use a calendar rule under a portable prompt schedule's `timing`, with an
explicit IANA time zone. For example:

```yaml
scheduling:
  command: auto
  schedules:
    weekday-cron:
      backend: ade
      owner: coordinator
      audience: [coordinator]
      timing:
        kind: cron
        expression: '0 9 * * 1-5'
        timezone: Etc/UTC
      contents: { kind: prompt, prompt: 'Run the coordinator pass.' }
    supervisor-rrule:
      backend: ade
      owner: supervisor
      audience: [supervisor]
      timing:
        kind: rrule
        expression: 'FREQ=WEEKLY;BYDAY=MO,WE;BYHOUR=9;BYMINUTE=0'
        timezone: Etc/UTC
      contents: { kind: prompt, prompt: 'Run the supervisor pass.' }
```

The examples run at 09:00 UTC, Monday through Friday for cron and Monday
and Wednesday for RRULE. When the T3 Code scheduler uses `Etc/UTC`,
apply and startup report a `fixed_time` schedule with `timeOfDay: "09:00"`
and weekdays `[1, 2, 3, 4, 5]` for cron or `[1, 3]` for RRULE. Use the existing `interval` setting for elapsed
cadences. Calendar rules outside the supported subset, including rules with
different scheduler time zones, are refused before a timer write.

On Orca, startup passes the expression and time zone to the native automation
command. Orca validates the rule before create or edit and reports any refused
fields. For example, Orca v1.4.318 rejects an RRULE containing `COUNT` and
supports hourly, daily, and weekly RRULEs within its native field limits.
For an existing workspace timer, follow startup's same-ID reconciliation
command and rerun startup to read back the effective rule. Use `schedule apply`
to record the verified workspace timer.
