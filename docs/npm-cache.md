# CI npm content cache

The [untrusted npm cache decision](adr/active/untrusted-npm-content-cache.md)
records authorization, trust limits and historical evidence from issue #18.
The sections below describe the current implementation and its fixture tests.

`setup-node@v4` still selects Node22. The install step sets the WASI flag;
checks load their bindings normally. After
setup, the workflow derives an identity from OS, architecture, exact Node/npm
versions and the SHA256 of the checked-in lockfile. A repository-ID/ref hash
names the local directory under `~/.cache/i247/npm-content-v1/`.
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

## Fixture verification

`tests/quality/quick-check.npm-cache.non-isolated.test.ts` runs the shipped workflow shell scripts against a real
loopback HTTP fixture registry and integrity-pinned tarball. It checks actual
cold/warm installs, stale node_modules replacement, deleted/corrupt content
refetch, partial index, restored archive, lock/architecture/ref changes and
failed-install hint invalidation. Its archive roundtrip uses a local copy, so
it is not evidence that GitHub cloud restore succeeded. Each scenario emits
duration and tarball download counts without credentials into
`dist/npm-cache-scenarios.json`, also printed and retained by CI. Real cloud/run/runner
evidence must be observed separately before declaring the issue complete.

## Candidate verification

Follow [manual CI](manual-ci.md) for candidate dispatch and diagnostics. Cache
selection cannot skip locked installation or the full quality gate. Historical
smoke and cloud receipts belong to the [cache ADR](adr/active/untrusted-npm-content-cache.md);
they do not establish current-candidate evidence.

Existing legacy storage is reused in place; new installations use i247. See
[rename compatibility](adr/active/i247-compatible-rename.md) for runtime, cache and lock fallback.
