# Quota throttling

Optional `projects.<id>.capacity.throttle` restricts admission automatically.
No setting preserves existing behavior and does not add capacity collection.
The factory config explicitly opts this repository in; its values are policy
choices, not defaults. The [design and stop addendum](https://github.com/maddevsio/i247/issues/301#issuecomment-6836686517)
describe the agreed scope. Implemented strategies are `notify`, `narrow` and `stop`;
`critical-only` and `pause-new` remain future strategies and are rejected in config.

```yaml config=projects.example
capacity:
  throttle:
    providers:
      codex:
        spendCredits: false
        windows:
          - windowMinutes: 300
            thresholds:
              - { id: low, belowPercent: 20, recoverPercent: 25, strategy: narrow, maxImplementers: 2 }
              - { id: empty, belowPercent: 5, recoverPercent: 8, strategy: stop }
    github:
      core:
        thresholds:
          - { id: low, belowPercent: 30, recoverPercent: 35, strategy: narrow, maxImplementers: 1 }
```

Configure any number of descending levels for each provider window and the
independent GitHub `core`/`graphql` buckets. Rule IDs and window durations must
be unique within their buckets. Enter strictly below `belowPercent`, clear at
or above `recoverPercent`; recovery must exceed entry. Matching anonymous pools
use the least remaining percentage. Recovery requires complete observations of
all active matching windows; a newly selected minimum is not a reset. Reset
evidence conservatively retains the latest matching reset, or stays unknown if
any matching reset is unknown. A known low window still restricts admission
when a sibling pool has expired. Missing, partial, expired and stale data
remain unknown. Existing restrictions persist through unavailable observations
until fresh recovery or their known reset; an unknown reset stays unknown.
Automatic transitions occur on ordinary commands; there is no scheduler or timer.

`narrow` admits new primary implementation lanes only below the configured cap.
All active levels compose using the smallest cap. Active ownership counts until
a matching owned result is published, or ownership is released/the issue closes.
An incomplete issue list cannot establish a free lane. Review and acceptance
can finish existing work without taking an implementation lane. The delivery
queue attempts at most one candidate per invocation while narrowed; new CI
dispatches share one project lane and defer on unknown or occupied run state.
Read-only CI priority validation precedes throttle reservation, so refusal
cannot strand a lane before dispatch. Existing reserve, readiness and exact-head
CI checks still apply.

`stop` dominates: no new assignments (including independent decision assignments),
CI dispatches or deliveries, including queue merge preparation. Already running
workers and CI are not cancelled. Read-only observation and owned evidence
recording remain available. Recovery can move from stop to narrow before normal.

`spendCredits: true` suppresses restrictions from that provider while keeping its
crossed levels visible. It neither enables billing nor consumes resets/credits.
Other providers, GitHub restrictions and actual rate-limit refusals still apply.
There is no model routing or inference of model-specific capacity. Caps are
project-local concurrency limits, not spending guarantees across installations.

Board, coordinator briefing and capacity share JSON state and text lines:
`throttle: normal (not throttled)` or `throttle: narrow|stop`, followed by reason
and reset details. Unknown-quota details stay on their own line.
Each cause retains its own reset time. Visibility-only providers are marked
`spendCredits=true`; unknown inputs are shown explicitly. The coordinator reports
state changes to its configured supervisor and continues permitted work without
waiting for a reply. `notify` reports a notice without restricting admission. Supervisor message
transport, status-issue publication and acknowledgment remain outside factory code.

CLI commands prepare one read-only capacity snapshot before invoking synchronous
domain gates. Library callers using an opted-in config must call operations inside
`withThrottle(config, projectId, operation)`; unprepared configured gates refuse.
The gates re-evaluate time/reset/freshness at each boundary. Unconfigured callers
retain their synchronous interfaces. `capacity` itself remains an observation,
never a launch permission or independent evidence.

Private state is under `$XDG_CACHE_HOME/i247/throttling` (absolute override)
or `~/.cache/i247/throttling`, shared by project/repository across worktrees.
Configuration/source changes invalidate hysteresis. Built-in collector identity
is fenced by its existing one-way successful-history binding; credentials and raw
account identity are not stored. External sources must change their configured
source identity when switching accounts: their sanitized schema has no account
identity. State failures refuse new configured admissions with a diagnostic.

Atomic reservations precede assignment/dispatch effects and survive restart.
Same-operation retries reuse reservations. Assignment observations retire confirmed
reservations; CI reservations clear only after a different terminal run is observed.
An uncertain external outcome does not free a slot or authorize another request.
Retained state is operational data: do not commit or delete it to bypass admission.
If an operation is proven never to have happened but no observation can retire
its reservation, coordinate explicit operator reconciliation of that exact slot.
This recovery does not promise exactly-once external execution or cross-host CAS.

Tests exercise owning functions/CLI with controlled capacity, GitHub, filesystem
and clock boundaries. Full `make check`, exact-head CI and independent review and
product acceptance are required. Live observations must distinguish an actual
crossing from a condition tested only with controlled fixtures; never burn quota
to manufacture a live crossing.

Existing legacy storage is reused in place; new installations use i247. See
[rename compatibility](adr/active/i247-compatible-rename.md) for runtime, cache and lock fallback.
