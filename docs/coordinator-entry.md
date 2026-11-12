# Coordinator entry

For this repository's default configuration, run `make briefing ROLE=coordinator PROJECT=i247`; keep PROJECT/CONFIG consistent.
Read the configured intake, then `make task-status PROJECT=i247 ISSUE=N FORMAT=json`.
Create tasks only through `make task-new`; see [creation inputs](interfaces.md#creating-tasks).
Reconcile intake, owners and merged/closed PRs; specialists implement, analyse, review and accept.
Assign bounded work with inputs, outputs, resources, owner, checkpoint and next trigger.
Keep one writer per conflicting resource, including PR bodies; release before replacement.
Read durable owner references before sending. Never revive stopped or superseded workers.
Use supported publishers; route missing commands to an owner, without manual body edits.
T3 replies are primary. Inspect and reuse the existing owner-bound alarm on resume;
follow configured cadence and ownership, and disable it on explicit stop. No local loop.
On replies or ticks, reconcile, dispatch ready independent work within known capacity, then yield.
Keep unknown capacity unknown. Record an owner, dependency and trigger for each wait.
Persist fact links, T3 owners and alarm ID/state. Merge only authorized exact-SHA candidates
with independent decisions and green gates;
verify merge and close only completed issue scope. Root owns product/scope decisions.

On start and after compaction, run `make -s handover PROJECT=i247
ROLE=coordinator SESSION=<actual-thread-id>` followed by `briefing`. The inventory
reads open GitHub tasks, ownership bindings, publications and next actions.
Private agent memory is not a source of factory rules. Record material facts as
supported decisions or comments; there is no off-record handover section.

Project `operatingRules` contain unique `id`, `text` (1–300 characters),
`appliesTo` (configured roles), `until` (`#N`, `owner/repo#N`, or null) and
`source`. Briefing filters rules by caller role. Handover shows coordinator rules.
Closed expiry issues mark rules expired with “remove from config” guidance;
unavailable observations remain unknown and visible. Remove expired entries
through reviewed config changes. Cross-repository expiry uses the named repository.

Pick the next ready task in board order: configured priority, dependency readiness,
then age. Coordinator briefing includes the same board. Change priority through
`make task-edit ... PRIORITY=<configured-name>`, so it survives a coordinator
restart; chat messages do not change task priority.

Run long commands such as `deliver` directly; do not hide them behind `| tail`.
Delivery prints each phase start and its elapsed time on stderr, followed by a
summary of total time and GitHub calls, writes and points. Stdout retains the
command result (including JSON). Unknown counters are reported as unknown.
On failure, the active phase and total are marked failed; retry using the
command's existing guidance. Compare exact revisions and delivery conditions
before attributing a timing difference to a code change.
