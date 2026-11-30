# Desired configuration and installation state

One configuration describes one project. Project settings sit beside `roles`,
`profiles` and `topology`; `id` is its identity. `--config` selects an installation.
The selected config supplies the project identity. A legacy single-entry `projects` mapping can be read
for migration; multiple entries require separate configurations and stores.

Desired policies, limits, models and roles belong in YAML. Actual thread bindings,
configuration consumption, STOP, pending obligations and bounded handovers belong
in the installation's private `state.json`. Routing does not grant role authority.

```sh
i247 config show --config i247.yaml --format json
i247 config set --config i247.yaml --role coordinator --session "$T3CODE_THREAD_ID" \
  --key ci.runners --value 2
i247 config status --config i247.yaml --format json
i247 config apply --config i247.yaml --role coordinator --session "$T3CODE_THREAD_ID"
```

`set` validates and atomically edits desired YAML. `unset` removes the desired
field, allowing its schema default; it accepts no value. These writes require the
trusted configured operational-writer capability and released runtime. A running
invocation or delivery candidate keeps its captured configuration. Finite state
budgets follow the next invocation; the directory path requires explicit stopped
relocation. An unavailable core leaves consumption unknown and does not prevent
an authorized desired configuration repair.

`apply` reconciles supported desired settings. Status distinguishes a desired
revision from each consumer's accepted revision, pending adoption and unknown
observations. CLI changes take effect on the next invocation. A running scheduler
captures configuration at startup; changed scheduling settings need its existing
owner to stop at a safe boundary and restart. Roles, profiles and topology require
session-owner reconciliation/replacement. No process or session restarts automatically.
An announcement is not consumption. Delivery-queue consumption is recorded only
at the real queue boundary; unavailable evidence stays unknown.

## Managed directory

`state.directory` defaults to `.i247` under the primary checkout root. Linked Git
worktrees share it; independent clones remain separate installations. Relative
custom paths use the primary root; absolute external paths are supported. An
in-repository directory and its recovery snapshot/originals siblings must be ignored. State files use private permissions,
symlink components are refused, and serialized atomic writes preserve originals
when validation or recovery fails. Configuration revisions and small core records
share one versioned `state.json`; entity owners can use owned subdirectories.

```sh
i247 state status --config i247.yaml --format json
i247 state check --config i247.yaml --format json
i247 state clean --config i247.yaml
i247 state reset --config i247.yaml --key all
```

Checks report schema/type errors, unknown paths, file counts and total/per-area
bytes against finite configured budgets. Unknown files are reported and preserved.
Clean previews eligible expired/disposable owned records; `--apply` explicitly
performs only that selection. Pending actions, unresolved records and unknown
files are retained. Entity owners supply schema and expiry decisions to the same
managed-directory implementation.

Reset previews the selected scope (`all`, `bindings` or `handovers`), local-only
losses, pending obligations and the snapshot path. Applying requires `--apply`
and `--value destroy:<id>:<selection>`, verified stopped registered guards and no
pending external obligations. Missing guard evidence is unknown and refuses reset.
Actual CLI writers and foreground schedule execution register their own process
PIDs in an existing core store; this creates no background process and never
initializes missing state. A new writer/guard invalidates an older reconciliation.
Replacing a named guard refuses while its previous process is active or unknown.
The complete original is retained outside the active directory in one bounded
`.snapshot` directory. Preserve/export that snapshot before another destructive
selection. Interrupted reset records its phase in the core and blocks normal
writers until the same operation resumes. Full reset leaves an uninitialized
baseline, clears local import/completion history and preserves STOP. Explicit source imports can rebuild that fresh baseline; initialization keeps new work held until OWNER resume. It never cancels CI, deletes external tasks, restarts
threads or declares outstanding obligations fulfilled.

Missing or corrupt state does not reconstruct local-only records. Explicit
initialization requires `--value acknowledge-unknown:<id>`; prefer restoring a
snapshot or importing explicitly observed sources. Restore validates a complete bounded snapshot manifest and every file digest,
then restores its owned records under a resumable core journal. It preserves
corrupt originals and orphaned atomic-write files outside the active directory
in one private bounded `.recovery-original` directory; preserve/export it before
another recovery. An orphaned atomic write blocks normal operations because its
STOP/pending changes are unknown. Preview with `state restore --value <snapshot>`;
apply additionally requires `--apply`. Restore requires observed stopped guards
from the current installation. Historical snapshot PIDs cannot provide that evidence.
If the active inventory is missing or corrupt, supply `--text <guard-observation.json>`:
the bounded JSON input contains `schemaVersion: 1`, `project`, the preview's
`installation` UUID, `complete: true`, `source`, `observedAt`, and `guards` mapping
each observed writer name to its `pid`, `source` and `observedAt`. The operator
must observe the complete current inventory; every PID is probed again before
recovery. Missing, live or inaccessible process evidence refuses recovery.
Valid current STOP, pending obligations and role/session facts survive damage to
other sections. Known foreign identity refuses recovery, and valid current OWNER
resume takes precedence over historical snapshot STOP. If no snapshot
survives, an explicit observed-record JSON import may set `acknowledgeUnknown: true`
and supply its observed `guards` inventory. Corrupt originals are retained before
regeneration; absent/live guards refuse recovery. Imported source facts merge
without silently removing STOP or pending obligations. This cannot reconstruct
records absent from the supplied sources. A surviving receipt from before data
loss requires reobserved source facts before its recovery journal can complete.
Restored runtime bindings become
stale and consumption claims require fresh evidence. Historical GitHub findings
are never automatically resurrected.

## Existing installations

Supported installations use a single-project configuration with desired values in
YAML and runtime observations in managed state. Preserve original configuration,
application receipts and historical source snapshots outside versioned docs after
verified cutover. Use the guarded restore or observed-record import paths above
for recovery.

A runtime binding records source/time and remains a routing observation. Deliberate
config pins take precedence, and mismatch/provenance are visible. Missing or stale
bindings require observation and explicit `state bind`; no thread is created.
Handover records keep the latest checkpoint for each role/session, refuse capacity
overflow, and preserve STOP/obligations until explicitly reconciled.

Changing the directory is a stopped migration: preview `state relocate --value
<target>`, then use `--apply --text move:<id>` after verifying guard admission.
Repeat the same source/target after interruption; never initialize an empty store
to replace a relocated installation. The original directory remains a recoverable
bounded snapshot. Reconciliation records source-backed observed resolution or
an accepted handoff for a selected pending obligation with `state reconcile
--key <id> --value observed-resolved|handed-off --text <evidence>`. It does not
perform that external action. Before destructive maintenance, the operator must
also declare `--value external-obligations-reconciled --text <evidence>` after
observing every registered guard stopped. Initialization and restore hold new
work until explicit `state resume --value owner-resume:<id> --text <OWNER instruction>`;
this records permission and starts no process or session. Live migration, variable removal and process boundaries belong
to the installation owner after verified delivery.

The inventory distinguishes the managed core from remaining delivery/publication,
throttling and schedule stores, disposable build/cache outputs, and external
canonical task/PR/check data. The following entity migration moves findings,
observations and historical handovers; this foundation does not claim those
stores or external task truth have already moved.

### Updating T3 workflow state

`i247 update` applies the prepared release's ordered SQLite migrations before it
activates that release. The migration revision lives in `workflow_schema`.
`PRAGMA user_version` retains the existing reader's compatible format, so an
interrupted activation leaves STOP and existing assignments readable by the old
launcher. Retry the same update after correcting the activation error.

After the exact-CI decision policy is prepared, the database retains historical
head-only decisions and refuses new assignments or decisions from the old
policy. An older recorded workflow must reach a terminal state before update
proceeds. Rollback refuses releases that predate the active decision policy.

## Continuous T3 observation

Set both role intervals to keep the supervisor and coordinator active after
their first briefings. Each interval is the maximum time that role waits in
the absence of observations.

```yaml
t3:
  environmentId: example-environment
  management:
    ref: i247-management
    params:
      project: example-project
roles:
  supervisor:
    observationIntervalMs: 300000
  coordinator:
    observationIntervalMs: 120000
```

A configuration without a selected issue runs only the observation cycles.
An owner-selected issue uses the existing single-task assignment path.

To use the built-in host observer, point `HARNESS_RUNTIME` and
`I247_WORKFLOW_CONFIG` in the T3 server environment to the verified installation
and its selected configuration. Run the installed observer scenario from the
same T3 environment:

```sh
t3 workflow start --key host-observation-1 --input '{"audience":"supervisor","id":"host-observation-1"}' i247-observe-host
```

The observer records the host reading in installation SQLite and then sends
its ID on the selected role's channel. If signalling fails, the next role pass
can still read the record. Reuse the same observation ID when retrying the same
event. Configure external triggers only after verifying their T3 access.

A schema-breaking source update requires recorded management and continuation
runs to be terminal. A running, waiting or paused run keeps the old schema and active
launcher. Use a fresh installation to try a new scenario while an existing
run still needs its current schema.


## Continuous T3 management

Set a positive `roles.<roleId>.observationIntervalMs` for each selected role
to enable separate waits. Existing configurations with the legacy interval
pair remain supported.
A configured issue can be assigned only after scope and coordinator admission.
The role cycle continues observing when that issue is blocked.

For a new continuous cycle, use a clean installation with a dedicated
`state.directory` and run `i247 start` after diagnostics reports
`workflow-ready`. Updating a previous installation preserves its recorded
management run. A repeated start for a retained run on the current decision
policy returns that run.

### Apply the active host-load threshold

In a running continuous installation, change
`sensors.host-load.thresholds` for `path: load5` and run
`i247 reload --config PATH`. The CLI validates the change against the
installation's accepted configuration, commits a new policy revision and
records a fact for each management role before signaling T3. A repeated
reload uses the same revision and signal IDs.

Each role finishes its current pass with its pinned revision. Before issuing
its next work instruction under the new revision, T3 asks the role to read
the full briefing and collects a fresh host-load reading. The comparison
uses the existing strict `above` rule for the five-minute load. An unavailable
reading keeps its reason and does not cross the threshold. Briefing and
`sense --sensor host-load --format json` show the active revision.

Other settings require a separate change to the installation. An incompatible
reload keeps the accepted revision. If a role signal fails after commit, the
recorded fact remains available and a repeated reload retries its signal.

## Workflow notifications

An owner channel can opt into `observer-fact`, `supervisor-result`, `management-escalation`, or
`task-started`. Set `notifications.workflowOrigin` to the T3 web origin used
by the recipient, and set `t3.environmentId` to the linked T3 environment.
The server renders each selected event as a short message with a link to its
workflow run. Task-started links name the GitHub issue and the T3 run. Use an origin reachable from the recipient’s browser. When the origin is absent, localhost, or wildcard, task-started is skipped and assignment proceeds. The supervisor event reports a structured disposition from the
scope check. Task start is emitted after the assignee's receipt and briefing
are confirmed and links to the verified child task run. Chat text stays in T3.

Use the existing channel setup with credential and recipient references, for
example:

```yaml
notifications:
  workflowOrigin: https://t3.example.org
  channels:
    operations:
      driver: telegram
      events: [observer-fact, supervisor-result, management-escalation, task-started]
      tokenEnv: I247_TELEGRAM_TOKEN
      chatIdEnv: I247_TELEGRAM_CHAT_ID
```

Keep those values in the T3 server environment or use the existing private
file references. i247 records one event and reserves each configured channel
before sending. A failed channel does not prevent attempts to the others.
A channel with an uncertain outcome keeps its reservation on workflow replay.

## Retaining management facts

Set `state.factRetention.cleanupAt` and `state.factRetention.acknowledgedAgeMs`
to opt into fact cleanup for a continuous T3 installation. When a role
acknowledges its pass, i247 checks the current run. Once the specified count
of acknowledged host-load facts is older than the configured age, it
removes those payloads in the acknowledgement transaction.

Unread facts, configuration facts, and facts without a recorded
acknowledgement time remain. A run with any assignment, decision, or delivery
evidence is excluded. Notification receipts remain available. A retained ID
prevents an expired fact from being measured, signaled, or inserted again.
Per-fact IDs are still retained indefinitely. Cleanup does not set an overall
SQLite size limit or shrink the file.

### Continuous approved queue

For continuous queue dispatch with the native task driver, configure both management observation intervals,
set `tasks.maxActive`,
and omit `t3.management.params.issue`. Configure the GitHub in-progress issue
label so management can account for existing assignments. Management pages only
through the factory ready and dependency-waiting labels. The coordinator sees
eligible candidates and verified free slots and records its selection in the
workflow journal. Admission rechecks STOP, approval, dependencies, occupancy
and existing assignments before writing and starting each selected task. An
unavailable occupancy observation leaves capacity unknown and skips selection. The configured owner
channel can subscribe to `management-escalation` for new blocker reports.

Use one active management run for a working queue. Start retries for the same
configuration reuse its launch identity. Separate configurations with separate
state directories remain independent installations.

The queue reads its named coordinator and child receipts from the local T3
workflow journal. After an accepted child returns, the workflow retains its exact
candidate and retries guarded delivery on the configured interval until delivery
succeeds or STOP takes effect. The slot remains occupied while delivery is blocked.
