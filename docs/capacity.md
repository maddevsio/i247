# Subscription capacity

`make capacity` uses the factory's TypeScript collectors by default. No Fleet
checkout or Python executable is needed. Fleet's
[`agent_capacity.py`](https://github.com/maddevsio/enji-fleet/blob/4753f0562012725bb7a9b4446c2d6cae9a49d3dc/tools/agents/agent_capacity.py)
is a reference for protocol and normalization, not a runtime dependency.

Codex starts `codex app-server --listen stdio://` in the system temporary directory,
initializes the protocol, then reads the account with `refreshToken: false` and
`account/rateLimits/read`. It never starts a turn, logs in, consumes reset credits
or answers a server request to refresh tokens. Requests follow the
[official app-server protocol](https://learn.chatgpt.com/docs/app-server).
Quota pools retain primary/secondary windows and `credits.has_credits`/`unlimited`;
account identities, arbitrary labels and credit balances are discarded.

Claude reads `$CLAUDE_CONFIG_DIR/.credentials.json` (absolute directory only),
falling back to `~/.claude/.credentials.json`. Only `claudeAiOauth.accessToken`
and optional `expiresAt` are used. Expired credentials are reported without refresh.
The sole HTTP destination is `https://api.anthropic.com/api/oauth/usage`; redirects
are not followed. Flat 5h/7d and structured session/weekly usage windows are
normalized; model-scoped weekly windows remain separate pools. Credentials are
reread after the request to detect a changed token. Files are never written;
symlinks, nonregular files and oversized credentials are rejected.

Each collector has a ten-second deadline and a 64 KiB response limit. Results
contain only sanitized `products[].quota`, windows, observations and closed failure
reasons. A failed provider remains unknown while a successful peer remains usable.
OpenCode and Kimi explicitly report unknown with
`no_supported_on_demand_interface` until their collectors are ported. Built-in
results, including failures, are not cached. This avoids stale identity bindings
and persists no credentials or credential-derived hashes.

Optional `capacitySource.command` still selects an external JSON source. Set its
`cwd` and `cacheFile` explicitly; paths resolve relative to the config file.
Only successful source snapshots are cached for 60 seconds. Source commands do
not inherit `MAKEFLAGS`, `MFLAGS` or `MAKELEVEL`. Malformed output includes a fixed
JSON/schema diagnostic without raw stdout/stderr. Source collection success alone
does not prove available quota: inspect each product and its windows.

## Verification

Run `make check` for controlled process, filesystem, HTTP and clock tests. These
cover initialization, account states, requests, output limits, deadline cleanup,
HTTP failures, credential changes, normalization and retry after failures.

For a live check from another directory:

```sh
cd /tmp && make -C <checkout> capacity
```

The first built-in smoke on 2026-11-11 returned `source: builtin`, `cached: false`
and live Codex/Claude observations. Codex retained its exhausted weekly window
and credit flags; Claude returned 5h/7d and scoped weekly windows. This is a
historical observation, not a current availability promise. Capacity is advisory;
it never authorizes launches or supplies independent task evidence.
