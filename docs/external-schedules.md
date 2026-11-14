# External sensor digest timer

T3 ticks are self-reminders and wake-ups. External user timers run periodic
commands and deliver sensor digests; T3 owns conversations and execution.
Supervisor periodic load checks belong in these sensor schedules. Agents act on
the delivered observations; missing capacity stays unknown.

Configure one trial first. Add this under `projects.<project>` in your config:

```yaml config=projects.example
scheduling:
  command: [/home/you/.t3/bin/t3]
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
* * * * * /absolute/i247/bin/i247 schedule run --config /absolute/factory.yaml --project example --format json >> /absolute/logs/i247-schedule.log 2>&1
```

Create the log directory beforehand and inspect failures in that log. The command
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
