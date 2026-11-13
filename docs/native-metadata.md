# Native issue metadata

Task hierarchy uses GitHub sub-issues. `--parent '#12'` creates a parent relation;
`--depends '#13,#14'` means those issues block this task; `--blocks '#15'` means this
task blocks #15. Parentage by itself does not block admission. Native mutation targets must remain
in the configured repository; existing cross-repository relations are observed
and retained until a separately authorized reconciliation. All prerequisites
must be observed closed before a task becomes ready. Incomplete native data or a missing native issue type
refuses admission. Closed-task recovery still verifies the existing exact-revision
delivery evidence; native closure grants no acceptance.

`--type Task|Bug|Feature` selects an enabled organization issue type.
`--priority critical|high|medium|low` selects the organization's Priority field:
critical maps to Urgent. Configuration retains numeric ranks and the three policy
switches; a custom name declares `option: Exact native option name`. Organization
admins manage definitions; factory commands refuse missing definitions instead
of creating them. Ready, waiting, backlog, ownership and PR state remain labels.

New task INPUT contains the four task sections only. Native relationship switches
replace the header table. For edits, omission preserves a native value;
`--parent —`, `--depends —` and `--blocks —` explicitly clear that relation. Read-only
previews use `--dry-run`. Found in remains discovery provenance, separate from
hierarchy and blocking relations. Native task publications retain owner-bound plans under
`.state/native-metadata`; keep that directory across retries and restarts and out of Git.

## One-time cutover

Only run live migration after delivery and the coordinator's explicit approval.
Pause conflicting factory writers across hosts. Use a released implementation
with the same trusted config, project and coordinator session throughout. Store
the plan and journal outside Git and retain them across restarts.

```sh
i247 metadata-migrate --project i247 --role coordinator --session actual-thread \
  --plan /absolute/private/metadata-plan.json
```

This is a dry run: it inventories every open issue, validates legacy source and
native definitions, checks conflicts and graph cycles, and writes an immutable
plan. Review the full plan, affected relation targets (including closed issues),
source cleanup and returned digest before approving it. The plan retains native
before/after facts, including values and relations that already match and need no
mutation. Apply and completed retries refuse drift in those approved facts;
only progress explicitly represented by the approved operations is allowed. A changed config requires
a new dry run. Unknown references, ambiguous priority/kind labels and conflicting
native values require explicit reconciliation. Do not edit a signed-off plan.

```sh
i247 metadata-migrate --project i247 --role coordinator --session actual-thread \
  --plan /absolute/private/metadata-plan.json --digest approved-digest --apply
```

The immutable plan and shared command receipt are flushed before external operations. Writes are
sequential through the shared GraphQL client, at least one second apart. Honor
rate-limit cooldowns and content-creation limits; do not run parallel writers.
Native readback precedes source cleanup. Cleanup removes converted label
memberships, preserves unrelated labels and historical managed metadata, and
removes only the recognized unmanaged task header. It does not delete label or
field definitions. Each affected owner reconciles the changed requirements
snapshot before publishing further evidence; the migration grants no acceptance.

On interruption or uncertain execution, inspect the reported state and explicitly
repeat the same command, plan, digest and session. Already completed native
operations are observed instead of blindly replayed. No external exactly-once or
cross-issue transaction guarantee is made. A new dry run after successful apply,
using a fresh --plan path, must report zero operations and zero cleanup. Retain the
original immutable plan for rollback. Verify native status, board order,
admission and the critical gate before resuming factory writers.

Rollback is a separate approved compensation, first reviewed against the retained
before/after plan. Coordinate the reader/runtime cutover with the coordinator.

```sh
i247 metadata-migrate --project i247 --role coordinator --session actual-thread \
  --plan /absolute/private/metadata-plan.json --digest approved-digest --rollback
```

Rollback restores original source before reversing migration-added native changes.
It refuses changed source or scalar values and never removes pre-existing edges.
Its own command receipt supports explicit retry. Stop on drift and reconcile with the
owner; do not force old snapshots over new work. Keep the isolated legacy importer
out of ordinary readers and retire it after the approved cutover is complete.
Follow-up #316 removes the migration-only `metadata-*` modules, CLI command,
output renderer and tests after the verified live run. Native plan storage,
graph validation and publication remain shared by task creation and editing.
