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

## Owner approval of initial role profiles

On a new installation, use `i247 setup` to show the owner the resolved provider,
model, effort and options for each role. After initializing installation state,
use the `i247 state approve-profiles` command printed in the setup plan to record
the owner's explicit instruction. The command requires the same role and session
authorization as `state resume`. A general resume instruction opens admission
but does not approve role profiles.

During bootstrap, startup withholds role launch and reconciliation offers while approval is
pending or while the configured assignments differ from the approved map. If
the host requires a change during bootstrap, show the owner the approved and
proposed profiles and record the decision before launching. Unrelated YAML
changes do not affect the approval.

Once the installation has recorded its standalone role bindings, later profile
edits follow the normal startup route. Existing installations can keep working
without an approval record. To record
approval voluntarily, use the command in the `ownerProfiles` object from
`i247 setup --format json`. The `config check --bindings` report shows technical
availability and recorded owner approval separately.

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

To close admission for an update, record the OWNER instruction with
`state stop --value owner-stop:<id> --text <OWNER instruction>` using the
authorized operator's role and session. Read back active STOP with
`state status`. Observe every old writer stopped before taking a consistent
copy. STOP records admission state and leaves processes and sessions unchanged.

The inventory distinguishes the managed core from remaining delivery/publication,
throttling and schedule stores, disposable build/cache outputs, and external
canonical task/PR/check data. The following entity migration moves findings,
observations and historical handovers; this foundation does not claim those
stores or external task truth have already moved.

### Recovering archived work receipts

| Fact | Authority and recovery |
| --- | --- |
| STOP, role bindings, config adoption, pending obligations | Managed core. Reconcile through the existing state commands. |
| Findings and observations | Managed findings areas. Preserve IDs and links with the managed snapshot. |
| Requirements, current ownership, PR head, CI, decisions and delivery | GitHub readback and the existing publication receipts. Keep #990's delivery proof in its owning source. |
| Interrupted legacy work | SQLite revision 15 checkpoint, joined by assignment run to its candidate and implementer. Preserve checkpointed runs and explicitly selected open candidates when publication readback is incomplete. Retain decisions on that exact head. |

Use a private directory outside managed state. Take a standalone SQLite backup
after the old writers have stopped, then record OWNER STOP on the target and
verify its registered writers are stopped. Run `state work-import --key
<private-receipts.sqlite> --value <archived-copy.sqlite>` with the authorized
operator's role and session. Read the results with `state work-read --value
<private-receipts.sqlite> --format json` using the same authority. The file is
bound to the managed installation ID. For an open PR whose current head is confirmed but whose historical ownership is missing, use a separate receipt file and add `--pr <number> --sha <head>` to select the exact archived candidate. Include it in the stopped config/runtime
backup alongside the managed state.

Compare the candidate's repository, PR, head and decisions with GitHub. Verify
the implementer's actual session before returning a conflict to them. If any
identity differs, reconcile with the coordinator before assigning or continuing.
The archived receipt provides the context for that decision. GitHub and the
registered session govern new writes.
