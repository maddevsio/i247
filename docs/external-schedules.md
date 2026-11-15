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

## Owner messenger notifications

Owner schedules can deliver through `projects.<project>.notifications.channels`
without a T3 thread mapping. Other audiences retain their existing T3 delivery.
For example (the credential value stays outside configuration):

```yaml config=projects.example
notifications:
  channels:
    owner-telegram:
      driver: telegram
      target: '123456789'
      tokenEnv: I247_TELEGRAM_TOKEN
      events: [schedule-digest, sensor-alert, message]
```

Provide the named environment variable to the invoking process using your
operational secret tooling. Never place its value in config, command arguments,
fixtures or the repository. The driver calls [Telegram Bot API sendMessage](https://core.telegram.org/bots/api#sendmessage).
It sends plain text and has no inbound reply handler.

Configure a schedule with `audience: [owner]` and the desired sensors. A changed
or rising-threshold digest uses the scheduler's automated sender marker. Channels
selecting `sensor-alert` receive owner digests containing an act-now crossing;
a channel selecting both events receives one message for that pass. Sensor
`audience` filtering applies before delivery. `sense` remains read-only.

`i247 notify --project example --role supervisor --session actual-thread-id
--to owner --text 'Operator attention requested'` sends an explicit message with
the configured role sender tag. The trusted startup role controls human contact.

Delivery saves intent in `.state/schedule.json` before sending. A failed or
uncertain send is never automatically retried; inspect the recipient and the
saved record, then explicitly reset that record before retrying. When several
channels are configured, earlier channels may already have received the message.
Telegram errors are sanitized so transport URLs and response bodies cannot expose
credentials. Long messages rejected by Telegram remain an explicit delivery
failure; no splitting or background retries are performed.
