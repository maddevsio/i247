# CI npm content cache

[Issue 18](https://github.com/maddevsio/project-24-7/issues/18) authorizes a
best-effort **untrusted** local content cache. It does not authorize trusting
cached installation output or treating a marker as passing evidence.

`setup-node@v4` still selects Node22; WASI remains selected for the gate. After
setup, the workflow derives an identity from OS, architecture, exact Node/npm
versions and the SHA256 of the checked-in lockfile. A repository-ID/ref hash
names the local directory under `~/.cache/project-24-7/npm-content-v1/`.
The ref includes PR merge identity, so a PR does not deliberately reuse a
sibling branch's local hint. These names prevent accidental collisions, not
hostile access under the runner account.

| Observed state | Archive decision | Required execution |
| --- | --- | --- |
| Matching successful-install hint and content/index directories | Skip cloud restore | Real `npm ci` with prefer-offline, then every required `make check` stage |
| No hint, changed identity or absent content/index directory | Attempt exact-key cloud restore | Import restored content if hit; install from available content/registry |
| Matching hint but individual content missing or corrupt | Hint may still skip archive | npm verifies/refetches content or fails visibly |
| Failed installation | Old hint invalidated; no new hint | Failure propagates; gate and backup do not run |

The install step clears the prior hint before invoking npm. It writes the hint
atomically only after npm succeeds and the lock hash is unchanged. npm ci always
replaces `node_modules`; that directory is never cached. A successful-install
hint says nothing about subsequent gate success or later completeness of cache
contents. A changed lock is cold for archive selection even when some reusable
package content remains locally.

Cloud operations use explicit `actions/cache/restore` and `actions/cache/save`.
Only `_cacache` passes through a fixed runner-temp staging path; no hint, logs,
credentials or installed modules enter the archive. Staging is reset each job.
A matching local hint never imports a cloud archive. The key contains the full
identity, with no broader restore keys. Native GitHub visibility still applies:
current/default/base caches can be visible, siblings cannot, and PR-created
caches belong to the merge ref. A stable staging path permits cloud reuse across
refs on the runner; a different runner path can cause a harmless cache-version
miss. Cloud absence falls through to ordinary npm registry fetching.

After successful gates, a cloud miss or skipped restore stages and attempts an
immutable backup. An existing key is not overwritten; a warm local run may find
that the archive already exists. If cloud service operations fail, their action
logs remain visible; no installation failure is caught or converted into success.
There is no blanket delete-and-retry. A cache error npm cannot heal fails the
command, requiring an explicit investigation/retry rather than hiding the error.

## Limits and observed evidence

The [npm v11 cache documentation](https://docs.npmjs.com/cli/v11/commands/npm-cache/)
describes content-addressed integrity checks and refetch on corrupt data, and
does not promise persistent availability. Those guarantees do not protect
against a hostile concurrent process with the same UID that can modify the
workspace, lockfile, cache or running program. Other writers' trust and runner
cleanup policy remain unknown. No same-UID isolation, reliable persistence or
verified historical RS-03 trust boundary is claimed. The delegated product
disposition explicitly permits this bounded untrusted optimization despite
those unknowns; no runner/global/org configuration is changed.

[Diagnostic run 42894393802](https://github.com/maddevsio/project-24-7/actions/runs/42894393802)
at `bfa3efd538a2e79bb26969abe2638bbb19640acd` observed two successful jobs on
`fleet-ci-01`, UID/GID1001:1001. HOME was0750 and npm/_cacache0755, without
symlinks. Its own marker survived about205 seconds between jobs and was removed
with its leaf directory. This is a narrow persistence observation only.

`tests/npm-cache.test.ts` runs the shipped workflow shell scripts against a real
loopback HTTP fixture registry and integrity-pinned tarball. It checks actual
cold/warm installs, stale node_modules replacement, deleted/corrupt content
refetch, partial index, restored archive, lock/architecture/ref changes and
failed-install hint invalidation. Its archive roundtrip uses a local copy, so
it is not evidence that GitHub cloud restore succeeded. Each scenario emits
duration and tarball download counts without credentials into
`dist/npm-cache-scenarios.json`, also printed and retained by CI. Real cloud/run/runner
evidence must be observed separately before declaring the issue complete.

## Reconciled candidate policy

The Check workflow retains current main's `push` trigger for `main` only and
manual `workflow_dispatch` with required `expected_sha`. The exact checkout/run/
requested candidate guard runs after Node setup and before cache selection or installation.
Feature pushes and pull requests do not submit jobs. Cache selection cannot
skip the mandatory locked install or complete WASI quality gate.

The one-off `npm-cache-smoke.yml` source is removed. Historical registered smoke
and discovery workflows remain disabled; their runs and refs are retained as
evidence. This change does not dispatch a replacement smoke or change runner
settings. New hosted evidence requires an authorized manual Check dispatch at
the final candidate SHA, under the [manual CI policy](manual-ci.md).

The [historical issue18 receipt](https://github.com/maddevsio/project-24-7/issues/18#issuecomment-6779067673)
records warm restore-skip and isolated actual cloud HIT at `7dd0f95`.
Those observations do not prove a new candidate. Local fixture archive copies
remain integrity/recovery tests, not GitHub cloud evidence. Exact candidate
local gates, independent review and applicable hosted evidence are required
before renewed scoped acceptance.
