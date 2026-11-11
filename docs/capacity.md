# Command capacity verification

The initial protocol comes from Fleet at
[`4753f0562012725bb7a9b4446c2d6cae9a49d3dc`](https://github.com/maddevsio/enji-fleet/blob/4753f0562012725bb7a9b4446c2d6cae9a49d3dc/docs/guides/agent-capacity.md).
No provider collector or credential logic was copied. Configuration and command
semantics are in [interfaces](interfaces.md#advisory-capacity-command).

## Live command smoke

On 2026-11-10, the implementer configured an ignored local YAML file with the
existing Fleet repository as cwd and its Make target as the source command.
The portable committed example remained unconnected.

The default example connects that Fleet checkout through `capacitySource` using
`[python3, -I, tools/agents/agent_capacity.py, --format, json]` directly;
plain `make capacity` needs no separate local YAML. Update `cwd` on other machines
or remove `capacitySource` to leave capacity explicitly unconnected/unknown.

```sh
make capacity CONFIG=.state/live-capacity.yaml
make capacity CONFIG=.state/live-capacity.yaml
```

The first command returned a fresh command snapshot observed at
`2026-11-10T18:51:34Z`. Codex, Claude and OpenCode quotas were available with
observations at `18:51:32Z`–`18:51:33Z`. Kimi was unavailable and retained its null
observation. The second command returned `cached: true`. This is a historical
smoke result, not a current capacity promise or model-routing decision. No account,
labels, credentials or raw stderr were printed or persisted in the adapter cache.
Local sanitized receipt: `.state/capacity-source-smoke.json` (not committed).

## Reproduction

Configure explicit local paths as documented, run the two commands and inspect
source/observation/freshness/cached fields. Do not substitute a fixture snapshot
for a live command acceptance. Deterministic tests separately verify malformed,
failed, timed-out and excessive-output sources; missing configuration; freshness,
reset windows; successful-cache reuse and invalidation; error retries; role
authorization; privacy; and Make environment isolation in a real subprocess. The output-limit probe uses a real subprocess.

Only successful snapshots are written to or reused from the cache. Malformed JSON
or schema failures include a short fixed diagnostic without source contents.
The adapter removes inherited `MAKEFLAGS`, `MFLAGS` and `MAKELEVEL` from source
commands while preserving the rest of the environment. A live regression smoke
from another directory is `cd /tmp && make -C <checkout> capacity` without `-s`.

A source command's successful exit alone does not establish quota availability.
Top-level status describes source collection; each product's quota status and
observation govern interpretation. Capacity never satisfies task evidence gates,
automatically selects a model or triggers an agent launch.
