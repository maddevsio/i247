# Subscription capacity

Run `i247 sense --sensor capacity` from a native ADE chat, its integrated
terminal, or a plain shell. i247 verifies the caller or terminal against the
ADE. In a plain shell, it uses a single verified local source or a verified
configured T3 environment. If both sources are available and the context leaves
the choice open, select a source explicitly.

```sh
i247 sense --sensor capacity --ade orca
i247 sense --sensor capacity --ade t3 --refresh
i247 sense --sensor capacity --native
i247 config check --bindings --ade t3
```

Use one of `--ade orca`, `--ade t3`, and `--native` per invocation. The
`capacity` command accepts the same selectors and requires `--role` and
`--session` with `capacity.snapshot` permission. It also accepts
`--refresh --instance-id <id>` for a specific T3 provider instance.

The report shows the source, account-specific quota where the ADE verifies the
account, and the age of each observation. A refresh compares the provider's
timestamps and keeps unchanged stale observations marked last known. Orca uses
its account reader's refresh throttle. Profile diagnostics report account, model
catalog and quota evidence separately. Configured external collectors retain
their capacity behavior when the invocation leaves the source unselected.

Compact capacity text shows usage credits per quota pool and banked reset
credits per account. A scheduled quota-window reset is separate from the bank.
The report labels retained credit and reset facts as last known. A fresh,
matched throttling decision can show credit continuation or a planned reset.

T3 Code 0.1.17's installed `ServerProviderUsageLimits` includes a reset
bank but can advance `checkedAt` on a live window update that retains the
previous bank. `server.getConfig` has no bank-specific observation time or
usage-credit balance. Both fields stay unknown in i247. See the
[T3 usage guide](https://github.com/pingdotgg/t3code/blob/7d83e0cad934/docs/user/usage.md).

Orca 1.4.318's installed `account list --json` forwards the `accounts.list`
rate-limit snapshot, including active and inactive account readings. Direct
Codex readings supply usage credits through `extraUsage` with unit `credits`
and a reset bank through `rateLimitResetCredits`. Unlimited records can use
zero as a placeholder for balance. A live-session merge can update windows
without updating these facts. Claude's bank can also come from a separate
grant cache, and the response does not establish the bank's observation time.
Only direct, attributed Codex readings supply recovery facts. An expired bank
entry contradicts a current availability summary and leaves the bank unknown,
including when other observed expiries are in the future. Valid quota windows
remain usable. An ADE read does not query native collectors to fill gaps.
The available ADE account identifiers cannot establish a key for the explicit
reset ledger. An ADE bank remains visible, and the policy uses its next
configured remedy when it reaches reset.

## Native collectors

Explicit `--native` uses the local TypeScript collectors for Codex, Claude,
OpenCode Go and Kimi.

Codex starts `codex app-server --listen stdio://` in the system temporary directory,
initializes the protocol, then reads the account with `refreshToken: false` and
`account/rateLimits/read`. It never starts a turn, logs in, consumes reset credits
or answers a server request to refresh tokens. Requests follow the
[official app-server protocol](https://learn.chatgpt.com/docs/app-server).
Before publishing limits or falling back after an RPC failure, it rereads the
account in the same session and rejects an identity change.
Quota pools retain primary/secondary windows, `credits.has_credits`/`unlimited`
and numeric `credits.balance` (including zero). The read requests
`excludeResetCreditDetails: false`; quota-level `resets.available_count` and sorted
`resets.expires_at` preserve the reported count and known expiries of available
reset credits. IDs, titles, descriptions and account identities are discarded.
Capacity CLI text shows the reported balance and observed expiry dates in UTC.
JSON also preserves the full expiry timestamps.
These fields are display only: they never consume resets, budget credits or change
throttle decisions. Missing counts/balances stay unknown; zero is an observation.
Last-known values retain their observation timestamp and unknown status, just as
quota windows do, and do not establish current reset or credit availability.

Claude selects an absolute `CLAUDE_CONFIG_DIR`, or uses `~/.claude`, and reads
`.credentials.json` in that directory first. If the file is absent on macOS,
i247 reads the selected configuration's Claude Code Keychain item through
`/usr/bin/security` with normal macOS authorization. Custom configurations use
their own item. A present but unreadable or invalid file fails the observation.
Only `claudeAiOauth.accessToken`
and optional `expiresAt` are used. Expired credentials are reported without refresh.
The sole HTTP destination is `https://api.anthropic.com/api/oauth/usage`; redirects
are not followed. Flat 5h/7d and structured session/weekly usage windows are
normalized; model-scoped weekly windows remain separate pools. Credentials are
reread after successful and failed requests to detect a changed token. Files are never written;
symlinks, nonregular files and oversized credentials are rejected.
The cedar-ember read uses the official CLI request surface (including its
User-Agent). An ineligible empty grant list does not establish a zero bank.
Claude reset counts are exposed only for live observations; historical quota
windows remain available with an unknown reset bank after failures.

OpenCode reads only the active `opencode-go` credential from the local SQLite
store: `$OPENCODE_DB` (absolute path) or
`$XDG_DATA_HOME/opencode/opencode.db` (default `~/.local/share/opencode/opencode.db`).
The connection uses Node's [read-only SQLite API](https://nodejs.org/download/release/v22.14.0/docs/api/sqlite.html#new-databasesynclocation-options)
and a one-second lock timeout. No or multiple active credentials remain unknown.
Only when the database is absent does it read `auth.json` in the same directory.
It requests `https://opencode.ai/zen/go/v1/usage` and requires the rolling 5h,
weekly 7d and monthly windows, preserving provider exhaustion indications.

Kimi reads `~/.kimi-code/credentials/kimi-code.json`, never the retired `~/.kimi`
layout. An expired OAuth token permits the Fleet-compatible fallback to an
explicitly configured `KIMI_API_KEY`; missing or invalid OAuth credentials do not
trigger a guessed fallback. Usage comes only from
`https://api.kimi.com/coding/v1/usages`. Current `usages.limit_*` ratios take
precedence over matching legacy `usage`/`limits[].detail` windows; month and
unknown windows stay separate and are never presented as spending permission.
Neither provider needs a CLI version probe or writes credentials.

HTTPS and Codex app-server have ten-second deadlines and 64 KiB response limits.
Results contain only sanitized `products[].quota`, windows, observations and
closed failure reasons. A failed provider remains unknown while a successful
peer remains usable. Redirects are never followed.

## Last-known observations

Every live success is atomically saved with mode 0600 in a private directory under
`$XDG_CACHE_HOME/i247/capacity` (absolute override only), falling back to
`~/.cache/i247/capacity`. The stored observation is schema-sanitized and
bound to its provider/credential using a one-way SHA-256 fingerprint. Tokens,
refresh tokens, account identities and raw provider errors are never saved.
The Codex binding uses its account/read identity after confirming login;
HTTP providers bind to the credential actually used. Switching the credential or
Kimi auth source cannot reuse a prior identity's observation. HTTP collectors
recheck the current credential after every response or transport failure and
before either saving a live result or reading historical windows. A changed or
unreadable credential yields `credential_changed` without historical windows.

On rate limiting, timeout, network failure, temporary provider/RPC failure or
invalid JSON, the latest matching success up to one hour old is returned as
`status: unknown`, `freshness: last_known`, with the original `observed_at` and
recomputed `age_seconds`. Elapsed reset windows become `expired_window` with null
usage/remaining percentages. No previous success, a future timestamp, older data,
a foreign binding or a permanent authorization/credential error yields unknown
without historical windows. Failed reads and last-known responses never modify
stored successes. Storage failure does not prevent a live result.

Each invocation still attempts live collection. Top-level `cached: false` means
this is not a reused whole snapshot; inspect each quota's freshness to distinguish
live from historical observations. Last-known capacity never authorizes a launch.

## Reset and balance probe evidence

Read-only probes on 2026-11-13 used the existing interfaces only:

| Provider | Observation |
| --- | --- |
| Codex | `account/rateLimits/read`: three available reset credits with epoch expiries and a decimal-string credit balance; sanitized recorded values are covered in `tests/capacity/codex.capacity-recovery.isolated.test.ts`. |
| Claude | The cedar-ember GET with CLI surface headers exposed three grants with `resets_left` values 0, 1, 1 (two available). Without those headers it returned `eligible: false`, `ineligible_reason: surface`, `grants: []`; that is unknown, not zero. Redacted fixtures cover both responses. Credit balance remains unknown. |
| OpenCode | `/zen/go/v1/usage` returned only `usage.rolling`, `usage.weekly` and `usage.monthly` windows. Banked resets and credit balances were **not exposed**. |
| Kimi | No usable local credential was available for a live `/coding/v1/usages` probe. Whether resets or balances are exposed remains **unknown**; no payload shape is inferred. |

OpenCode and Kimi therefore display unknown reset/credit observations; Claude exposes its live reset bank when the CLI surface is eligible.
A quota window's reset timestamp never implies a banked reset. A null balance
never implies zero. Probe evidence describes the observed account and interface,
not a promise about every provider account or future response.

## External source compatibility

External snapshots carrying recovery fields use `schema_version: 2` (the kind
remains `agent_capacity_snapshot`). Version 1 is still accepted for existing
sources. The optional quota `resets` object contains nullable `available_count`
and an `expires_at` array of UTC timestamps; optional pool `credits.balance` is a
nullable nonnegative finite number. Missing fields remain unknown. Schema parsing
strips arbitrary metadata from both versions.

Optional `capacitySource.command` still selects an external JSON source. Set its
`cwd` and `cacheFile` explicitly; paths resolve relative to the config file.
Only successful source snapshots are cached for 60 seconds. Source commands do
not inherit `MAKEFLAGS`, `MFLAGS` or `MAKELEVEL`. Malformed output includes a fixed
JSON/schema diagnostic without raw stdout/stderr. Source collection success alone
does not prove available quota: inspect each product and its windows.

## Verification

Run `make check` for controlled process, filesystem, HTTP and clock tests. These
cover initialization, account states, requests, output limits, deadline cleanup,
HTTP failures, credential changes, SQLite store selection and read-only behavior,
current/legacy normalization, successful-history restart and invalidation, and
retry after failures. No live provider calls are made by these tests.

For a live check from another directory:

```sh
i247 sense --sensor capacity --config /path/to/i247.yaml
```

The first built-in smoke on 2026-11-11 returned `source: builtin`, `cached: false`
and live Codex/Claude observations. Codex retained its exhausted weekly window
and credit flags; Claude returned 5h/7d and scoped weekly windows. This is a
historical observation, not a current availability promise. Capacity is advisory;
it never authorizes launches or supplies independent task evidence.

## GitHub reserve

Each project accepts `capacity.github.reserve`, a non-negative integer;
zero disables the reserve. See [generated defaults](configuration.md#generated-schema-defaults). For example, under a project's config:

```yaml
capacity:
  github:
    reserve: 1500
```

Capacity remains factory-wide: its GitHub line uses the maximum reserve across
all configured projects, displays that reserve, and marks `low` when remaining
is strictly below it. JSON includes `github.reserve` and `github.status`.
`task-assign` uses its own project's reserve and refuses new assignments below
it with exit 2 and `GitHub reserve: N left < R, resets HH:MM` (UTC). Unknown
remaining does not block; equality is allowed. Existing assignment retries and
other verbs continue normally.

Existing legacy storage is reused in place; new installations use i247. See
[rename compatibility](adr/active/i247-compatible-rename.md) for runtime, cache and lock fallback.

## Explicit banked reset consumption

`capacity` remains read-only. Threshold remedies use an ordered `onThreshold`
list at provider or window scope: `[credits, reset]` or `[reset]`. Unavailable
remedies fall back to the threshold strategy; see
[generated schema defaults](configuration.md#generated-schema-defaults).
Crossed notify levels appear as `notice` without capping implementation or CI.
Shipped policies report `stop` below 1% remaining; `narrow` requires explicit opt-in.
Quota `stop`, unavailable throttle observations and occupied implementation/CI lanes
emit notices on stderr and let the operation proceed. Unknown observations remain
unknown. The existing delivery, identity and write-ownership gates still apply.
Explicit `narrow` queue limits continue to bound each queue invocation.
The coordinator relays a newly observed notice to the supervisor in one line. Credits require fresh evidence of available credit. Exhausted ordinary usage does not veto
the separate credit pool. `onThreshold` alone controls remedy order; legacy
`spendCredits` is ignored when that list is configured. Capacity text and JSON name
the selected remedy and list reasons for skipping earlier entries.
Legacy `spendCredits: true` retains its visibility-only behaviour; false retains
the configured threshold strategy. Missing balances and counts remain unknown.

Only a trusted coordinator using released code may run:

```sh
i247 capacity-reset --provider codex --role coordinator --session actual-thread-id
```

Claude uses the same verb with `--provider claude`. Both re-read their provider
before consuming. The [reset admission owner](../src/throttle/observation.ts)
resolves `keepResets` and `maxPerWindow` fallback limits.
Cooperating processes share a provider writer lock and durable intent ledger
across projects and checkouts. A crossing key identifies one logical attempt;
recovery must be observed before another crossing in the same window. The
window budget counts confirmed spends and uncertain attempts. Changing a reset timestamp alone never rearms a crossing or drops active usage. Confirmed refusals do not spend that budget. Pending attempts retain the fallback.

If the effect is uncertain, retry explicitly with `--retry`; the persisted key
is reused. Claude retries replay the saved grant ID even if it has become exhausted or is no longer next; fresh grant selection is reserved for new attempts. A retry can recover the provider outcome and does not promise
exactly-once external execution. Never delete a pending ledger to retry.
The coordinator sends each consumed reset's one-line report to the supervisor.
Fresh capacity reports remaining resets and any planned reset as a notice;
planning a reset does not cap admission.

Claude consumption uses an internal, unofficial cedar-ember API, as recorded
in the reset ADR. It validates credentials, organisation, grant eligibility,
window coverage and responses. Unknown or unreadable responses retain a
sanitized configured fallback. Ordinary Claude capacity/reset reading and backoff
remain owned by #330; missing reset data remains unknown. Tests use fake HTTP
and process boundaries and never spend real credits or resets.

## Quota observations and retry behavior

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
read-only OAuth usage with credentials from the selected configuration file or
macOS Keychain item as described above. Tokens are never refreshed, logged or cached.
Read `products[].quota` for windows, Codex banked reset counts/expiries and credit
balances, and `observed_at`/`freshness`. Capacity observations are read-only; coordinator-only `capacity-reset` consumes banked resets through configured ordered throttle remedies (see [capacity](capacity.md)). Resets and balances in ordinary observations are display only;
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
without `MAKEFLAGS`, `MFLAGS` and `MAKELEVEL`. See [capacity](capacity.md).

## GitHub request accounting

`i247 github-inventory` lists the reviewed per-verb request budgets by REST and
GraphQL transport (`--format json` for fixture data). Each row names a tested
scenario; pagination, retries and CI attempt verification can add work. Commands
print REST/GraphQL request counts and observed GraphQL primary points; `+unknown`
means a charged request did not return a usable cost. GraphQL admission uses
`capacity.github.graphqlReserve` (see [generated defaults](configuration.md#generated-schema-defaults)), independently
of the existing core reserve. Configured priority reserve authority applies to
both buckets. `capacity` reports each bucket's reserve and low/available status.

The board bulk reader uses the shared GraphQL client, small nested connections,
complete-page guards and an explicit query cost/node calculation. CI identifies
workflow/head/event/run attempt through GraphQL. Since CheckRun has no attempt
field, candidate jobs retain a REST attempt-membership check; that fallback adds
one request per inspected run, rather than rediscovering CI for unrelated PRs.
The board preserves unknown facts and refuses incomplete GraphQL collections.

### Effective candidate advice

Quota observations do not authorize actions. Candidate selection and capacity advice
use the same existing ordered remedy facts from the selected installation policy.
Fresh available authorized credits allow continuation of the configured profile with
no operator action; notify requires only configured coordinator notification handling.
A true stop or applicable implementation narrow can select the next configured ordered
candidate without another owner approval. Unconfigured provider/model changes require
explicit authority. All configured and observed windows, including unknown durations,
still participate; unknown candidates remain unverified, not newly stopped.

Retained decisions preserve identity and hysteresis, but retained credits are last known
and never fresh spending permission. Unknown/stale facts create no new restriction.
A scoped stop uses existing recovery/owner decisions; assignment stays advisory and
provider capacity never creates a CI gate. Reset planning remains a notice; only the
trusted coordinator may consume via existing reset safety checks. A threshold alone
grants no provider/model change, credits or RESET permission.

See the [implementer profile comparison proposal](implementer-profile-comparison.md)
for an experiment comparing review outcomes among eligible candidates.
