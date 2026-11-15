# External sensor digest timer

T3 ticks are self-reminders and wake-ups. External user timers run periodic
commands and deliver sensor digests; T3 owns conversations and execution.
Supervisor periodic load checks belong in these sensor schedules. Agents act on
the delivered observations; missing capacity stays unknown.

Configure one trial first. Add this under `projects.<project>` in your config:

```yaml config=projects.example
scheduling:
  command: [t3]
  senderTag: '[i247 scheduler]'
  threads:
    supervisor: actual-supervisor-thread-id
    coordinator: actual-coordinator-thread-id
  schedules:
    quotas:
      intervalSeconds: 300
      sensors: [capacity]
      audience: [supervisor, coordinator]
      condition: changed
```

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
The configurable `senderTag` prefixes each digest; its default is `[i247 scheduler]`.
The message also names the project and schedule.
`t3 thread send <thread> <message>` queues by default (no `--wait`); this sends to existing threads only; it never launches agents.

For cron, use absolute paths and a user account with the T3 CLI authenticated.
For example, poll once per minute; each schedule enforces its own interval:

```cron
* * * * * PATH=/absolute/node/bin:/home/you/.t3/bin:/usr/bin:/bin /absolute/i247/bin/i247 schedule run --config /absolute/factory.yaml --project example --format json >> /absolute/logs/i247-schedule.log 2>&1
```

Set the Node and T3 CLI directories in PATH explicitly: cron does not load your
shell profile or nvm environment. Create the log directory beforehand and inspect failures in that log. The command
exits nonzero on observation, state or delivery failure. There is no daemon,
automatic retry or backoff machinery in i247.

State lives in the project's ignored `.state/schedule.json`; the directory lock
`.state/schedule.lock` refuses overlapping passes. A completed observation prevents
repeated unchanged digests, including after process restart. A send intent is
persisted before the CLI runs. A failed/interrupted send has an unknown outcome:
subsequent passes refuse that recipient until an operator reconciles it. Inspect
the target thread and state, then explicitly clear `failed` if delivery occurred,
or remove that recipient's state entry to request a new observation/send. This
may duplicate an already delivered message; exactly-once external execution is
not claimed. Stop the timer before editing state. After an abandoned process,
verify no pass is running before removing its lock directory.

The one-hour live quota delivery trial to supervisor and coordinator (issue #441,
AC-02) is staged after landing; fixtures and dry-run do not establish live delivery.

## i247 deployment

The tracked `config/i247.yaml` owns the quota digest (900 seconds, changed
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
* * * * * PATH=/absolute/node/bin:/home/you/.t3/bin:/usr/bin:/bin /absolute/i247/bin/i247 schedule run --config /absolute/i247/config/i247.yaml --project i247 --format json >> /absolute/logs/i247-schedule.log 2>&1
```

A dry run shows a supervisor alert only when a configured sensor threshold is
crossed; silence below threshold is expected. It does not prove live delivery.
