# Schedules and observed backend state

One configuration declares both T3 model wake-ups and i247 sensor digests.
Declarations are desired intent, not proof of an installed task or running process.
T3 owns model execution; the existing i247 foreground loop owns sensor passes.
Agents act on observed facts; missing observations remain unknown.

Configure one trial first. Add `scheduling` at the root of the selected single-project config:

```yaml
scheduling:
  command: [t3]
  alias: '[i247 scheduler · automation]'
  schedules:
    quotas:
      backend: i247
      owner: coordinator
      enabled: true
      delivery: queue
      steerWhen: urgent
      timing: { kind: interval, intervalSeconds: 300 }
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

Read both backends through the same inventory:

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
Recurring timing is `kind: interval` with `intervalSeconds` (at least 60 for T3);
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
the CLI-based observations and configuration notices.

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

- Linux: `systemd-run --user --unit=i247-schedule --property=Restart=on-failure /absolute/node /absolute/i247/bin/i247.mjs schedule loop --config /absolute/factory.yaml`.
  This transient unit lasts until reboot; for login startup put the same ExecStart
  and Restart in a user service and enable it with `systemctl --user enable --now i247-schedule`.
- macOS: `launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/local.i247.schedule.plist`.
  Create that plist with Label `local.i247.schedule`, ProgramArguments containing
  the absolute Node path, i247.mjs path, `schedule`, `loop`, `--config`, config
  path. Set RunAtLoad and KeepAlive to true and
  StandardOutPath / StandardErrorPath to absolute log paths.

These use OS supervision only; i247 installs no service. Stop/disable the prior
cron or OS timer before starting the loop. `schedule run` remains available for
one pass, exits nonzero on failure, and refuses `--tick-seconds`.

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

## Owner messenger notifications

Owner schedules can deliver through `notifications.channels`
without a T3 thread mapping. Other audiences retain their existing T3 delivery.
For example (the credential value stays outside configuration):

```yaml
notifications:
  channels:
    owner-telegram:
      driver: telegram
      chatIdEnv: I247_TELEGRAM_CHAT
      tokenEnv: I247_TELEGRAM_TOKEN
      events: [schedule-digest, sensor-alert, message]
      timezone: Europe/Moscow # optional; defaults to host timezone
      format: human # optional; Telegram default, or compact
```

Choose exactly one credential reference: `tokenEnv` names an environment variable, or
`tokenFile` names a UTF-8 file containing the credential (surrounding whitespace
is trimmed). For example, replace the `tokenEnv` line with
`tokenFile: ~/.config/i247/telegram.token`. A `~/` prefix expands through
`os.homedir()` for the invoking user; other paths are used as supplied.
The chat ID is personal data: use exactly one `chatIdEnv` or `chatIdFile`
reference, never an inline `target`. For example, replace `chatIdEnv` with
`chatIdFile: ~/.config/i247/telegram.chat`. Chat files use the same home expansion,
whitespace trimming and sanitized errors as credential files.
Provide both values through your operational secret tooling. Never place its value in config, command arguments,
fixtures or the repository. The driver calls [Telegram Bot API sendMessage](https://core.telegram.org/bots/api#sendmessage).
It has no inbound reply handler. Telegram defaults to escaped HTML human digests;
`format: compact` preserves the existing agent text without HTML parsing. T3
threads use terse compact sections, one per sensor with one capacity line per
provider. Both layouts separate sections with blank lines. Human labels follow `roles.supervisor.language`,
falling back to the project language (Russian and English labels are supported).
Reset times use the channel `timezone` or the host timezone. Each provider has
one line: green for available quota, yellow at 10% or less, red for exhausted
or disallowed usage, grey for unknown quota. All windows and remaining
percentages are shown. GitHub budgets appear only when their status is low;
the action line appears only when a sensor requests action.

Configure a schedule with `audience: [owner]` and the desired sensors. A changed
or rising-threshold digest uses the channel layout. Channels
selecting `sensor-alert` receive owner digests containing an act-now crossing;
a channel selecting both events receives one message for that pass. Sensor
`audience` filtering applies before delivery. `sense` remains read-only.

`i247 notify --role supervisor --session actual-thread-id
--to owner --text 'Operator attention requested'` sends an explicit message with
the configured role alias. The prefix resolves active canonical assignments by
trusted role/session and uses the canonical assignment owner, or the configured role
alias when no task is assigned. No message payload supplies an alias.

The trusted startup role controls human contact:
`human: none` (including an omitted rule) refuses before saving intent or sending;
`human: inform` and `human: ask` permit this outbound notification.

Scheduled delivery saves intent in `.state/schedule.json`; explicit `notify` uses
`.state/notify.json` and its own lock so a foreground scheduler does not block it.
Both save intent before sending. Scheduled digests retry at the next due interval
after an uncertain send, with a duplicate-delivery notice. Explicit `notify`
messages are not automatically retried: inspect the recipient and saved record,
then explicitly reset that record before retrying. When several
channels are configured, earlier channels may already have received the message.
Telegram errors are sanitized so transport URLs and response bodies cannot expose
credentials. Long messages rejected by Telegram remain an explicit delivery
failure; the driver itself performs no splitting or retries. Scheduled delivery
uses the next-interval retry policy described above.

## i247 deployment

The tracked `i247.yaml` owns the quota digest (900 seconds, changed
observations) and supervisor act-now alerts (900 seconds, threshold crossings).
The coordinator turn-rate and message-load sensors use `t3` from PATH.
The enabled act-now schedule selects delivery-waste. The SUP and CRD quota
digests show queue pressure from their existing thread observations.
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

A dry run shows a supervisor alert only when a configured sensor threshold is
crossed; silence below threshold is expected. It does not prove live delivery.


The tracked owner Telegram channel uses only `tokenFile` and `chatIdFile`
references. `schedule run --send-owner-now` selects the single enabled i247 interval
schedule whose only recipient is `owner`. The i247 `owner-feed` schedule combines `capacity`, `host-load`, `board`,
`delivery-waste` and `message-load` into one owner message. The `quotas` schedule retains capacity and host-load for T3
supervisor/coordinator audiences.
Installed acceptance requires the supervisor's actual runtime and natural-digest
readback after delivery. Fixture tests and dry runs never read either operational
credential file and do not establish live delivery.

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
