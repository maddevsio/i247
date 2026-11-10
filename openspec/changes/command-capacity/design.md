# Design

Trusted configuration optionally declares `capacitySource.command` as argv,
`cwd`, and `cacheFile`; paths resolve against the config location. The initial
protocol is Fleet's version-1 `agent_capacity_snapshot`. An absent source never
executes a command and remains unknown. The portable example does not hardcode
another repository path or require Fleet to exist.

The command runs directly, without a shell, with stdin ignored, a fixed 30-second
timeout and 64-KiB stdout/stderr limits. Errors become fixed reason codes; raw
output and stderr are never returned. A schema projection retains only known
product/source/reason enums, quota status, booleans, numbers, timestamps and
bounded window arrays. Account/catalog metadata, arbitrary labels and strings
are discarded before persistence or output. Unknown reason/source strings become
null rather than being echoed.

A command/cwd fingerprint separates caches. The sanitized local cache reuses a
result for 60 seconds, including command failures, so one dispatch wave does not
repeat probes. Missing, malformed, foreign or future caches are misses; inability
to persist a cache does not fail unrelated work. Fleet owns longer provider
cache/backoff; this wrapper never passes a no-cache override or selects an auth
fallback itself. No command executes until an explicit capacity request.

Snapshot and provider observation ages are calculated from their real timestamps.
Freshness compares raw milliseconds before display rounding: 300000 ms is fresh,
300001 ms is stale. A future or older-than-five-minute observation is unknown; source `last_known`
remains unknown. Cached quota windows that have reset become expired with null
percentages. Neither unknown data nor exhausted quota creates a workflow gate.
No profile-to-subscription inference is introduced; explicit role routing is a
separate task.

`make capacity [CONFIG=...]` prints one JSON document and requires no production
DB. It uses the configured role/session at startup (default sample coordinator),
checks `capacity.snapshot` capability and shares the same adapter as MCP. Startup
context merely points to the command; reading context does not probe capacity.
