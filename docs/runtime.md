# Runtime installation and verification

The runtime baseline is Node.js 22.13 or newer in the Node 22 series. CI
uses Node 22, including the packaged CLI and timer precheck smoke tests.
A targeted SQLite warning replay on Node.js 25.2.1 leaves the Node 22
baseline unchanged.

Follow the [live-runtime decision](adr/active/verified-live-runtime.md).
From the i247 checkout, `i247 install-from-source --config PATH --runtime PATH --ref REF`
or `make install-from-source CONFIG=… RUNTIME=… REF=…` resolves a commit, clones it into a unique
release directory, installs its locked dependencies, runs `npm run conformance`
against the candidate's built executable, then runs read-only smoke
commands before atomically renaming the `current` symlink. Releases have their
own node_modules.

The CLI prints a JSON result with `--format json`. Successful activation
reports `command`, `runtime` and `status: verified` on stdout. Runtime logs
and smoke progress go to stderr.

Configure smoke targets in the selected factory YAML:

```yaml
runtimeSmoke:
  - project: example
    config: factory.yaml
    issue: 133
    pr: 120
```

Each config path is relative to the containing YAML. Use explicit existing issue
and PR numbers for each project being served. Missing fields or a missing
manifest refuse the update with exit 2; supply all four fields before retrying.
During a staged YAML migration, supply a retained configuration readable by both
revisions for the update comparison. Validate the converted YAML separately
before adopting it and retain the previous file for rollback.
The candidate must understand the selected configuration schema. Smoke reads the
candidate's own command catalog and runs briefing, task-status, pr-status,
capacity and board. A revision without board prints `board: not provided by this
revision`; other missing commands fail closed. No board implementation is added
by the installer. External capacitySource commands are refused because they can
write outside the smoke boundary.

Smoke HOME, provider directories, XDG cache/config/state and temporary paths are
inside the release's .smoke directory. GitHub uses the existing GH_CONFIG_DIR
(or ~/.config/gh) for authenticated reads. Provider credentials are deliberately
not copied; unavailable quota remains unknown. Smoke never publishes issue or
PR bodies or changes assignments. No real runtime installation is needed for
development tests: filesystem tests use temporary directories and mock only the
process boundary.

Updates run the same JSON smoke commands in current and candidate releases, pairing
reads by command and selector to minimize changes in live GitHub facts between reads.
Before activation, task decisions (scope and purpose), PR outcome verdicts (criterion
ID, including result and CI), and task/PR owners are compared. A passed fact becoming
non-passed or disappearing, or a known owner changing or disappearing, refuses the
update with a single line naming the project, issue and field. Unknown-to-known facts
and wording changes are allowed. Invalid comparison JSON fails closed. First install
has no baseline and retains command-success smoke behavior. Both releases use the
candidate's isolated smoke environment; the current release is never modified.

A failed clone, dependency install, conformance matrix or smoke removes the candidate and leaves
current unchanged. `i247 rollback --runtime /path` restores the
previous release without reinstalling or rerunning commands. Keep release
folders while referenced by current or previous. Updates serialize using an
exclusive .update-lock directory. After a crash, inspect current, previous and
the incomplete release before manually removing a stale lock and retrying.
There is no automatic retry or promise of exactly-once external execution.

Activation persists an activation.json journal before switching current. Once
current switches, the release is committed: a later reporting or filesystem
failure never deletes it. Retry the same command after fixing the reported
failure; startup completes the previous-pointer update from the journal before
starting another operation. A failure before current switches preserves both
existing pointers. Cleanup only removes candidates referenced by neither pointer.

Runtime smoke passes an explicit `--config` to every command. `briefing` also
receives `--role`, `task-status` receives `--issue`, and `pr-status` receives
`--pr` and `--issue`. `capacity` receives `--role` and the dedicated
`runtime-smoke` session. That session supplies advisory startup context and grants
no issue assignment. Tests exercise the CLI parser with controlled provider
and GitHub process boundaries.

Existing legacy storage is reused in place; new installations use i247. See
[rename compatibility](adr/active/i247-compatible-rename.md) for runtime, cache and lock fallback.

## Source checkout launcher

`make install` installs a launcher that uses the source checkout. It compares
the compiled build's revision and source hash before running `dist`.
Dependencies are accepted only when the install receipt matches the lockfile
hash. Concurrent installs and builds serialize, then recheck the receipt or
build stamp before doing work. Keep the primary checkout clean and develop in
linked worktrees. If the launcher reports an abandoned lock, inspect its owner
before retrying. [Build freshness decision](adr/active/compiled-launcher-with-revision-bound-build-freshness.md)

## Live coordinator entry point

Use the installed, verified launcher for live coordination. From a clean factory
source checkout, set `CONFIG` to the selected factory YAML, `RUNTIME` to the
installation root and `REF` to a trusted revision:

```sh
make install-from-source CONFIG="$config" RUNTIME="$runtime" REF="$sha"
"$runtime/bin/i247" --config "$config" briefing --role coordinator
```

Without an explicit runtime path, the CLI uses `I247_RUNTIME` when set, then
the installation associated with the verified launcher when it can identify one.
Otherwise, it defaults to `~/.local/share/project-24-7/runtime` if the legacy
`~/.local/share/project-24-7` directory exists, even if both storage directories
exist. Fresh installations without the legacy directory default to
`~/.local/share/i247/runtime`. Choose a separate source runtime when preparing a
writer for [release CI](package-releases.md#exact-ci-before-merging).

## Existing installations

See [runtime option renames](install-migration.md#runtime-option-renames) when
changing launchers and smoke manifests during adoption.
The `update-from-source` Make target still runs the same verification as
`install-from-source`. Use `i247 rollback --runtime PATH` to restore the
previous release.

The updater reads each revision's command catalog separately, including the
previous flat catalog layout. It sends the retired project selector only to
retained revisions that advertise it. When moving from an older updater, run
the source target from a checkout that contains the new updater.

## Handoff with a stopped installation

Rehearse on a separate config, state directory and runtime root. Use a private
directory for the backup and receipts. State and config can contain private
installation data.

1. Suspend schedule triggers and record their prior settings. In the outgoing
   installation, stop admission and observe the scheduler, agents and any
   pending writes. With a release that supports it, use
   `i247 state stop --config "$config" --role "$role" --session "$session" --value "owner-stop:$project" --text "$owner_instruction"`.
   Read back `state status` and verify each writer has exited or finished its
   write before making the copy. A STOP receipt alone does not establish this.
2. Record the old launcher version and both release pointers. Preserve the config
   and whole stopped state together. For a legacy SQLite store, include its
   SQLite backup and run `PRAGMA integrity_check` on a disposable copy. Use
   `task-status` and PR readback to inventory active assignments, PRs, head SHAs
   and pending external actions. Keep the original backup sealed.
3. From the intended source checkout, run
   `make install-from-source RUNTIME="$runtime" CONFIG="$config" REF="$new_sha"`.
   Compare the selected launcher's `i247 version --format json` field `sha` with
   the full SHA. For an older launcher, use `i247 --version`. Check
   `state check` and compare assignments, candidates, decisions and pending
   actions to the inventory before reopening admission.
4. If any comparison fails, keep admission stopped. Observe writers again,
   retain the failed state for investigation, and use
   `i247 rollback --runtime "$runtime"` if activation switched the
   pointer. Verify the old SHA. Restore the paired config and state from the
   sealed copy at the original paths while writers remain stopped. Reobserve
   external actions before retrying them. Rollback of the runtime pointer
   does not restore data or reverse GitHub actions.
5. After successful readback and an explicit OWNER instruction, use
   `i247 state resume --config "$config" --role "$role" --session "$session" --value "owner-resume:$project" --text "$owner_instruction"`.
   Verify the STOP state and pending obligations, and re-enable the selected
   schedule triggers once. Continue through the existing role chat after
   confirming the binding.

## Project update and client packages

Use the project checkout to update an operator-managed runtime. The source route
resolves the requested revision, installs locked dependencies and runs conformance
and read-only smoke checks before activating it.

```sh
make install-from-source CONFIG=/path/to/factory.yaml RUNTIME=/path/to/runtime REF=origin/main
```

For a client installation, `i247 update` accepts a trusted local npm archive.
Supply the archive path, the full source commit SHA and the SHA-256 digest from
the trusted release record. The client validates the archive and configuration
before switching the active release. `i247 rollback` restores the previous release.

```sh
i247 update --runtime /path/to/client --config /path/to/factory.yaml --artifact /path/to/i247.tgz --sha aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa --digest bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb
i247 rollback --runtime /path/to/client
```

For a first write from a source launcher, follow the printed package installer
command. It selects the runtime root and target configuration. Retry the
authorized operation using the path printed as `Launcher:`.

When the selected configuration needs an unpublished revision, a source checkout
also prints a package activation command pinned to its exact commit. Run it from
a trusted i247 checkout, then retry the authorized operation with the launcher
under that runtime root. The client checks out the exact commit in a temporary
checkout and runs that revision’s package installer. Older revisions without the entry point use
the legacy npm pack path. Use `--repo` to select a trusted
repository explicitly. With no `--repo`, the current directory supplies the
repository. Release CI requires the separate smoke-verified source runtime.

```sh
i247 update --runtime /path/to/client --config /path/to/factory.yaml --ref aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa --repo /path/to/i247
```

The release installer uses the same package activation and verifies the archive
against the version, source SHA and digest embedded in the downloaded installer.
The archive ships a lockfile. The installer reaches the staged candidate without
preinstalled dependencies, then runs `npm ci --omit=dev --ignore-scripts` once
before launcher and config validation. The installer runs before project setup. Run `i247 hello` in the target repo to
configure the project and validate bindings. It needs no existing issue or PR
for smoke checks. Provide the target configuration when explicitly updating an
existing installation so the candidate can validate compatibility.

The runtime's local activation pointers and verification receipts establish
writer provenance. Keep the runtime directory under your own account's control.
Package activation leaves the selected source SHA pinned. Normal factory writes
and GitHub delivery require the usual role and session authorization and leave
the runtime and source checkout unchanged when upstream moves or diverges.

From the installed launcher, run:

```sh
i247 update --check
i247 update --check --format json
```

The check reads the stable release metadata and tag identity. It exits 0 with
`up-to-date`, `update-available`, or `unknown`, and leaves the active runtime
unchanged. JSON includes `command`, `runtime`, `status`, `active` (version and
SHA or null), and `latest` (version, SHA and `releaseNotes` URL or null).
An unknown result includes a `reason`. Checks fetch no package archive.

Published updates use `curl` to read public i247 release assets. Use `--release` with a stable SemVer version
(with or without the `v` prefix) or the full lowercase source SHA. Both selectors
resolve the same release. The launcher checks the release manifest and Git tag,
then verifies the selected installer's SHA-256 before invoking it. A missing
package can be built explicitly with `--ref`.

Installer protocol 1 takes `--protocol 1 RUNTIME CONFIG VERSION SHA`.
Paths are absolute and the version and full source SHA must match the installer’s
pins. Exit 0 returns a JSON object containing `version`, `sha`, and
`restartRequired` on stdout. Diagnostics go to stderr. The installer owns the
runtime lock, candidate validation, and pointer switch. Unsupported protocols,
digest mismatches and installer errors stop the update. Older releases without
the protocol entry use the legacy archive path.

### Migrate directly from v0.1.2

Download the new target release’s pinned `install-i247.sh` and verify its
SHA-256 against that release’s trusted metadata. Run it with the existing
runtime root and configuration. The v0.1.2 built-in updater requires a
self-contained archive, so use the new installer for this migration.

```sh
I247_RUNTIME=/path/to/client bash install-i247.sh --config /path/to/factory.yaml
/path/to/client/bin/i247 version --format json
```

Check that the source SHA matches the target. The installer reuses the existing
config and state. If you need to restore v0.1.2, run
`/path/to/client/bin/i247 rollback --runtime /path/to/client` and verify the
restored SHA.

v0.1.1 predates the `github` block. For this pinned update, pass a retained
configuration with top-level `githubReadiness` and use ordinary GitHub CLI
authentication. Keep the App-enabled configuration for runtimes that support
`github.readiness` and `github.identity`.

```sh
i247 update --runtime /path/to/client --config /path/to/legacy-compatible.yaml --release v0.1.1 --format json
```

Successful updates exit 0 and return JSON with `status: "verified"`, the
selected `version` and `sha`, and `releaseNotes` for a published package.
A refused update exits 2. Package and compatibility refusals return
`status: "refused"` and `reason`; configuration errors include the affected
field and expected value when the candidate provides those details.
Use `i247 config check --bindings` separately to check external bindings.
