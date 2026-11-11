# Coordinator entry

Run `make briefing ROLE=coordinator PROJECT=sample`; keep PROJECT/CONFIG consistent.
Read the configured intake, then `make task-status PROJECT=sample ISSUE=N FORMAT=json`.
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
