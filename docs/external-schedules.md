# External sensor digest timer

T3 ticks are self-reminders and wake-ups. External user timers run periodic
commands and deliver sensor digests; T3 owns conversations and execution.
Agents act on the delivered observations; missing capacity stays unknown.

Configure one trial first. Add `scheduling` at the root of the selected single-project config:

```yaml
scheduling:
  command: [t3]
  alias: '[i247 scheduler · automation]'
  schedules:
    quotas:
      intervalSeconds: 300
      sensors: [capacity]
      audience: [supervisor, coordinator]
      condition: changed
```

Register the existing audience threads in installation state with `state bind`
after explicit initialization (see [installation state](operational-config.md)).
Use the audience names as keys, such as `supervisor` and `coordinator`, and record
actual thread IDs with source provenance. Optional `scheduling.threads` values
are deliberate config pins; they take precedence and report mismatches.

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

Run `i247 schedule run --config /absolute/factory.yaml --project example
--dry-run --format json` first. Dry-run prints the intended queue messages and
leaves observation/delivery state unchanged. Then run without `--dry-run`.
The configurable `alias` prefixes each digest; its default is `[i247 scheduler · automation]`.
The message also names the project and schedule.
`t3 thread send <thread> <message>` queues by default (no `--wait`); this sends to existing threads only; it never launches agents.

Start the foreground scheduler with absolute paths (no cron required):

```sh
/absolute/node /absolute/i247/bin/i247.mjs schedule loop --config /absolute/factory.yaml --project example --tick-seconds 60 --format json
```

It runs a pass immediately, then every 60 seconds by default. `--tick-seconds`
accepts whole seconds from 1 to 999999. Each schedule still enforces its own
minimum interval. Passes never overlap; a pass longer than the tick is followed
by the next pass immediately. Ctrl+C / SIGTERM finishes the active pass and
releases the lock. Observation failures are logged to stderr and the loop
continues on its next tick. Uncertain digest sends log a notice and retry at the next due interval;
a duplicate digest is possible. `--dry-run` can also be used with the loop.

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

- Linux: `systemd-run --user --unit=i247-schedule --property=Restart=on-failure /absolute/node /absolute/i247/bin/i247.mjs schedule loop --config /absolute/factory.yaml --project example`.
  This transient unit lasts until reboot; for login startup put the same ExecStart
  and Restart in a user service and enable it with `systemctl --user enable --now i247-schedule`.
- macOS: `launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/local.i247.schedule.plist`.
  Create that plist with Label `local.i247.schedule`, ProgramArguments containing
  the absolute Node path, i247.mjs path, `schedule`, `loop`, `--config`, config
  path, `--project`, project ID; set RunAtLoad and KeepAlive to true and
  StandardOutPath / StandardErrorPath to absolute log paths.
- Windows (PowerShell): `schtasks /Create /TN i247-schedule /SC ONLOGON /TR '"C:\Program Files\nodejs\node.exe" C:\i247\bin\i247.mjs schedule loop --config C:\i247\factory.yaml --project example' /F`.
  Run the task as the authenticated user. In Task Scheduler settings disable the
  execution time limit and enable restart on failure. Stop gracefully with Ctrl+C
  when run in a console; forced service/task termination can leave the lock.

These use OS supervision only; i247 installs no service. Stop/disable the prior
cron or OS timer before starting the loop. `schedule run` remains available for
one pass, exits nonzero on failure, and refuses `--tick-seconds`.

State lives in the project's ignored `.state/schedule.json`; the directory lock
`.state/schedule.lock` is held for the loop lifetime and refuses a second loop or concurrent one-pass run. A completed observation prevents
repeated unchanged digests, including after process restart. A send intent is
persisted before the CLI runs. A failed/interrupted send has an unknown outcome.
The next due interval retries the digest and logs a notice, even if the sensor
data is unchanged. No state reset is needed. This may duplicate an already
delivered message; exactly-once external execution is not claimed. After an abandoned process,
verify no pass is running before removing its lock directory.

The one-hour live quota delivery trial to supervisor and coordinator (issue #441,
AC-02) is staged after landing; fixtures and dry-run do not establish live delivery.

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

`i247 notify --project example --role supervisor --session actual-thread-id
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
It also configures the coordinator turn-rate and startup-friction command adapters.
Both use `t3` from PATH. Startup friction alerts above thirty matching incoming
messages in one keyword group in the latest 100 messages; this is a sample count,
not a per-agent startup measurement. Tune this explicit initial threshold from
observed friction rather than treating every routine CI mention as an incident.

From the deployed checkout, verify before enabling delivery:

```sh
bin/i247 config check
bin/i247 sense --project i247 --sensor coordinator-turn-rate --role supervisor
bin/i247 schedule run --project i247 --dry-run --format json
```

The supervisor switches the existing `i247-schedule-trial` cron entry after this
change lands. Replace the trial config path with the tracked config path:

```cron
* * * * * PATH=/absolute/node/bin:/home/you/.t3/bin:/usr/bin:/bin /absolute/i247/bin/i247 schedule run --config /absolute/i247/i247.yaml --project i247 --format json >> /absolute/logs/i247-schedule.log 2>&1
```

A dry run shows a supervisor alert only when a configured sensor threshold is
crossed; silence below threshold is expected. It does not prove live delivery.


The tracked owner Telegram channel uses only `tokenFile` and `chatIdFile`
references. The `owner-digest` schedule combines `capacity`, `host-load` and `board` into one
owner message. The `quotas` schedule retains capacity and host-load for T3
supervisor/coordinator audiences; startup-friction threshold alerts remain enabled.
AC-02 remains pending: after landing, the supervisor runs the primary runtime
and records receipt of one quota digest and one test alert. Fixture tests and
dry runs never read either operational file and do not establish live delivery.

## Sensor observations and configuration

`i247 sense --project i247 [--sensor capacity|board|conflicts]` observes sensors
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

Projects can configure `sensors` by ID. Omitted built-ins are enabled; `enabled:
false` disables one. `audience` selects interested roles (`--role` filters the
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

`i247 schedule run --project i247 [--dry-run]` performs one configured sensor
observation/delivery pass. External timers own cadence; T3 ticks remain
self-reminders and wake-ups. Use `i247 schedule loop --project i247` for a foreground scheduler (60 s tick). See [the cross-platform startup and recovery guide](external-schedules.md).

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
