# Install and update i247

The [STOP-before-update decision](adr/active/stop-before-runtime-update.md)
defines the management lifecycle around runtime activation, including what
must be saved before update and how a replacement management run resumes.

## Operator sequence

| Current state | Action | Expected result |
| --- | --- | --- |
| Management is running | Run `i247 stop` for this installation. | STOP prevents new admissions. In-flight delivery or CI saves its checkpoint at the next guard. |
| STOP is active | Verify that the management run has stopped and required checkpoints are saved. Run the update command for the intended source or package. | The updater validates and prepares the release before activation. |
| The new runtime is active | Run `i247 start` for the same configuration. | The replacement management run restores saved candidates and checks their exact revisions before delivery. |

## First declarative management release

Validate the intended YAML with `i247 config check`. Stop the previous
management run and confirm that active assignments and pending delivery writes
have reached a safe disposition. Retain its release, configuration and SQLite
state together for rollback. Choose a fresh ignored or external
`state.directory` for the declarative release before installing it.

On subsequent STOP and restart of a declarative installation, use that same
directory to recover its exact candidates, assignment bindings, stages and
pending reports. See the [configuration guide](configuration.md#declarative-management-and-task-routes)
for role routing and schedule fields.

The updater mounts a new workflow revision alongside earlier revisions in
the same T3 data directory. An update from v50 to v51 uses the usual
STOP, update and start sequence with the existing declarative state
directory. Leave the mounted v50 files and their forwarding entries in place
so earlier runs can still resolve their workflow definitions.

## Inspect installed workflow files

For a newly mounted revision, i247 writes `.i247-install.json` in the
revision directory. The marker lists file paths relative to the T3
`workflows` directory, including the forwarding entries, and their SHA-256
digests. Existing unmarked revisions remain unmarked. A revision directory
can also contain files from other sources.

To preview the recorded files, set `workflow_home` to the T3 data directory
used by the installation and read its marker:

```sh
jq -r '.files | to_entries[] | [.key, .value] | @tsv' "$workflow_home/workflows/v51/.i247-install.json"
```

The preview establishes the recorded installation contents. Before planning
removal, reconcile those contents with the current and previous releases of
every installation sharing that T3 directory, retained releases needed for
recovery, and T3 run or launch references. A T3 run listing alone cannot
enumerate installations or their rollback slots. Treat missing markers,
unknown references, and changed or unlisted files as reasons to preserve the
affected files. Install and update leave mounted files in place.

## Update from a client package

Use a retained package and its trusted source SHA and SHA-256 digest. An optional
package version pin must also match.

```sh
i247 update --runtime /path/to/runtime --config /path/to/i247.yaml \
  --artifact /path/to/i247.tgz --sha FULL_SOURCE_SHA --digest SHA256
```

The package contains the built CLI. The updater checks the artifact digest,
package identity, launcher SHA and configuration. For a T3 installation the
prepared release installs its versioned workflows and migrates SQLite before
switching the active pointer. Client update runs without the project test tree.
It runs no conformance, project tests or project smoke. Package activation
retains the existing package privilege mode.

From an i247 Git checkout, the client can also build the package itself:

```sh
i247 update --runtime /path/to/runtime --config /absolute/i247.yaml --ref origin/main
```

The CLI resolves the local ref to a commit, builds from a detached checkout with
locked dependencies and installs the resulting package through the same update
path. Without `--repo`, refs are resolved in the current local checkout.

With `--repo`, run from any directory. Git fetches the selected branch or full
commit SHA directly from the specified repository. The server must allow the
requested commit to be fetched. Only select repositories and revisions whose
build scripts you trust.

```sh
i247 update --runtime /path/to/runtime --config /absolute/i247.yaml \
  --repo https://github.com/maddevsio/i247.git --ref main
```

## Install and update a verified project runtime

Use the project checkout to verify and activate a source release with live
writer authority.

```sh
make update-from-source CONFIG=/absolute/i247.yaml RUNTIME=/path/to/runtime REF=FULL_SOURCE_SHA
```

Each project update, or a first `i247 harness-install`, resolves the selected
revision, clones it into a unique release directory, installs locked dependencies,
builds through `npm run conformance`, and runs read-only project smoke before
mounting workflows, migrating SQLite and activating. Releases have their own
node_modules. Keep the T3 data directory and project config in place. Follow the
[live-runtime decision](adr/active/verified-live-runtime.md).

The public install, package update and rollback commands emit a single JSON
result on stdout with `--format json`. Runtime progress goes to stderr.
`make update-from-source` reports the verified release in text.

Configure smoke targets in the factory YAML passed as CONFIG:

```yaml
harnessSmoke:
  - project: example
    config: factory.yaml
    issue: 133
    pr: 120
```

Each config path is relative to the containing YAML. Use explicit existing issue
and PR numbers for each project being served. Missing fields or a missing
manifest refuse the update with exit 2; supply all four fields before retrying.
The candidate must understand the selected configuration schema. Smoke reads the
candidate's own command catalog and runs briefing, task-status, pr-status,
capacity and board. Missing commands fail closed unless the candidate catalog marks the smoke route as unavailable. External capacitySource commands are refused because they can
write outside the smoke boundary.

When using a separate YAML for smoke, give it a dedicated state directory. For
example, add the following to the smoke YAML and ignore `.state/smoke/` in Git.

```yaml
state:
  directory: .state/smoke
```

Use a distinct directory for each smoke configuration. The updater checks core
state ownership before cloning or building. If it finds a conflict, change the
smoke configuration to point at its own directory and retry. Preserve the other
installation's state in place.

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
current unchanged. `i247 harness-rollback --runtime /path` restores the
previous release without reinstalling or rerunning commands. Keep release
folders while referenced by current, previous or a live workflow launch.
A verified release reserves its canonical path and source SHA in the installation's
SQLite database before starting a T3 management or acceptance-retry run. The pin
becomes usable with the matching durable launch receipt. A launch with an
unconfirmed receipt must be retried from the original verified release.

A recorded pin takes precedence over the activation slots. After rotation, the
pinned release can dispatch CI, publish decisions and
perform the management run's admitted delivery. Each path checks T3 liveness
and its existing assignment, candidate and STOP constraints. Decision retries
read back completed comments and reconcile pending comments against their
original publication marker. Terminal or retired T3 runs lose write authority.
Rollback changes the activation slots without transferring or clearing pins.
Preserve SQLite receipts and retain the pinned release until the run finishes.
Updates serialize using an
exclusive .update-lock directory. After a crash, inspect current, previous and
the incomplete release before manually removing a stale lock and retrying.
There is no automatic retry or promise of exactly-once external execution.

Activation persists an activation.json journal before switching current. Once
current switches, the release is committed: a later reporting or filesystem
failure never deletes it. Retry the same command after fixing the reported
failure; startup completes the previous-pointer update from the journal before
starting another operation. A failure before current switches preserves both
existing pointers. Cleanup only removes candidates referenced by neither pointer.

### Recover a decision from a run launched before runtime pins

If the existing task is paused at `record-review` or `record-acceptance` because
the release rotated out, run this command from the current verified runtime.

```sh
<runtime>/bin/i247 start --mode recover-decision --config /absolute/i247.yaml \
  --issue ISSUE --pr PR --sha FULL_HEAD_SHA
```

For a continuous queue, recovery checks the recorded management parent and the
issue-scoped queue assignment, then follows the parent's recorded invocation to
the actual T3 child. Recovery reads that child's paused checkpoint and
the completed decision on its original review or acceptance thread. It verifies
the retained release identified by the host briefing and checks STOP, the exact
candidate, and current CI. The current verified runtime reconciles that decision
using the original durable receipt and comment marker. The recovery grant applies
to that installation and checkpoint for the duration of the command.

The command returns the publication URL, approval status and T3 child run ID.
Recovery preserves both activation slots and leaves the checkpoint paused.

To continue an approved review, restore write authority for the original verified
release. If it is in the previous slot, use the documented runtime rollback.
Then run `t3 workflow resume CHILD_RUN_ID` in the same T3 environment. T3 retries
the failed record step using its completed agent receipt. The decision writer
reads back the recovered publication and the child proceeds to independent
acceptance using the existing exact CI evidence while it remains current.
If the original release is outside both slots, the rollback command cannot
restore it. Keep the task paused until the runtime operator can restore the
original release through a supported activation route.

Runtime smoke passes an explicit `--config` to every command. `briefing` also
receives `--role`, `task-status` receives `--issue`, and `pr-status` receives
`--pr` and `--issue`. `capacity` receives `--role` and the dedicated
`runtime-smoke` session. That session supplies advisory startup context and grants
no issue assignment. Tests exercise the CLI parser with controlled provider
and GitHub process boundaries.

Existing legacy storage is reused in place; new installations use i247. See
[rename compatibility](adr/active/i247-compatible-rename.md) for runtime, cache and lock fallback.

## Upgrading across removal of `--project` (#819)

The old verified updater puts `--project` in the candidate's smoke commands.
The new candidate refuses that option. For this one-time upgrade after merge,
update the clean primary checkout to the merged `origin/main` and run
`make update-from-source` using the verified source update command in this guide. The updater derives the candidate's
identity from the explicit config and supplies the retired selector only to the retained release when its
catalog advertises it. Resume verified-runtime updates after activation.

## Live coordinator entry point

Live coordinators must use a verified runtime, never a development checkout.
Run `i247 harness-install --config /absolute/factory.yaml --ref origin/main` once;
subsequent updates use the project Make target above. The runtime defaults to
`~/.local/share/i247/runtime`. Use `HARNESS_RUNTIME` or the explicit runtime path
for another location. Invoke live commands with
`<runtime>/bin/i247 --config /absolute/factory.yaml ...`.

## Continuous role observations

List selected sensor IDs in `roles.<roleId>.sensors`, beside the role profile.
All workflows can use these lists. Sensor definitions and access still come
from `sensors` and built-in defaults. The sensor's `audience` restricts who may
read it. An empty list requests no observations. The continuous management
workflow defaults to host-load for a role with no list.

```yaml
roles:
  supervisor:
    sensors: [capacity, host-load]
  coordinator:
    sensors: [flow]
```

Managed role passes select sensors from the current role configuration. Each
pass receives available observations and a retry command for inputs that could
not be verified in its bounded acquisition. Use
`workflow.management.schedules` for cadence and session mode. Queue polling
runs independently of these passes.

The tracked configuration names its local selectors and owner Telegram
credentials in [.env.example](../.env.example). Pass the environment to the
launcher and the T3 workflow host through the process supervisor. A selector
can be a literal or an explicit `{ env: VARIABLE_NAME }` reference. The
initializer continues to write literal selectors. Telegram also supports the
existing private file fields. The optional telemetry path can be set via
`I247_T3_CONTEXT_SOURCE`.

Use the same explicit references for Telegram:

```yaml
notifications:
  channels:
    owner-telegram:
      driver: telegram
      token: { env: I247_TELEGRAM_TOKEN }
      chatId: { env: I247_TELEGRAM_CHAT_ID }
      events: [task-started]
```

Values come from the process environment first, then from the private `.env`
beside the selected installation YAML. Keep `.env` out of Git and use
[.env.example](../.env.example) for the variable names. In GitHub Actions,
map repository Variables and Secrets to the corresponding step or job
environment entries. For example, set `I247_T3_PROJECT` from
`${{ vars.I247_T3_PROJECT }}` and `I247_TELEGRAM_TOKEN` from
`${{ secrets.I247_TELEGRAM_TOKEN }}`. The CLI uses that environment directly.

Management starts the task workflow for each admitted issue. The declared stage
graph determines which operation follows a recorded candidate, an exact CI
result, or an independent decision. A rework edge can return the task to the
bound implementer. Delivery is complete after observation verifies the exact
merge and issue closure. See the [task lifecycle](architecture.md#task-lifecycle).

### Recover a v44 decision paused on an invalid revision field

Keep STOP active and retain the child journal, including the reviewer notes.
Check that the queue entry has a suspended candidate checkpoint before
cancelling the paused run. A saved candidate includes the assignment,
implementer, candidate head and the current stage. If it is missing, the
replacement startup refuses the unfinished task. Preserve the installation and
have the operator checkpoint the task before cancelling it. Do not clear its
queue entry or retry the malformed v44 decision receipt.

Once the checkpoint is verified and the old management run and its children
are terminal, update to v45 and start with the same declarative state directory.
Saved candidates resume serially before fresh READY work. The replacement reuses
published decisions only when the exact revision still matches. A review that
never published requires an independent reviewer to confirm the findings.

For an unsuspended v44 queue, keep STOP active, back up the state and retain
each worker worktree and T3 journal. Prepare a JSON manifest with the
management run ID in `parent` and a `tasks` array. Each row contains the
numeric `issue` and full `head`. Include `child` for the registered candidate
with a failed review record. For a local commit without a registered PR,
retain the commit at `refs/i247-recovery/<first eight parent characters>/issue-N`
in the source repository. Set `repositoryPath` to its absolute checkout path
if the management checkout has a separate Git database.

From a verified build of the recovery release, run the preview before applying.
Apply writes and reads back the checkpoints atomically.

```sh
i247 start --config /absolute/i247.yaml --mode plan-queue-recovery --input-file /absolute/recovery.json
i247 start --config /absolute/i247.yaml --mode apply-queue-recovery --input-file /absolute/recovery.json
```

Check the returned worker, scope, head and stage for every issue. The review
notes are available in the preview for the independent reviewer and are never
published by the recovery command. After apply, cancel only the identified old
children and bring the old management run to a terminal state. Start v46 with
the same installation and `tasks.maxActive: 1` to continue one task at a time.
Local work continues on its assigned thread and passes through ordinary PR
registration, CI and decisions.

### Recover a decision worktree collision on v46

Keep STOP active. Use the recovery manifest with the current management run,
the exact registered head, and the child whose review briefing failed before
the decision turn. Preview the manifest. The affected issue must retain its
review stage and previous progress. Other suspended candidates remain in place.

After verifying the preview, apply the checkpoint change and compare its
readback. Terminate the old paused child and management run only after the
checkpoint is suspended again. Start v47 with the same declarative state
directory. The replacement uses a fresh decision worktree branch and observes
current CI before recording the review. Leave existing branches and worktrees
in place.

Starting with v48, cancelling a queued child under STOP preserves its existing
checkpoint. The management workflow stops processing the queue without reporting
the cancellation as a blocker or releasing the task slot.

### Re-register a changed head after an interrupted review

With STOP active, provide the prior registered `head`, the interrupted
`child`, and `replacementHead` in the queue recovery manifest. The preview
verifies the new head on the same assigned GitHub PR. Use the v49 CLI to apply the reviewed plan
before cancelling the old child and terminating management. The replacement
management asks the original implementer to submit that exact head on the
same PR. CI and independent decisions run for the new candidate.

### Recover a finished pre-review conflict refusal

Under STOP, use the queue recovery manifest with `recoverConflictRefusal: true`
for each explicitly selected issue. Include the exact registered `head` and the
`child` that stopped before review on a confirmed `pr_conflicts` observation.
Keep `tasks.maxActive` at 1. Preview, verify the original worker and open PR,
then apply and check the readback. Delivered tasks are refused. Other suspended
tasks can appear in the same manifest without the flag to check that they are
unchanged. Restart with the conflict-routing workflow and the same state
directory to resume the suspended tasks serially.
