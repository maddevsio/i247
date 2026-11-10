# Design

Baseline ROLE+PROJECT opens no database. Explicit task/assignment selectors open
an existing database with SQLite readOnly and one read transaction. Resolve
assignment-only selectors and reject unknown, wrong-project, wrong-role,
noncurrent or ended assignment references. This snapshot is guidance, never a
trusted MCP actor or permission to mutate production. Task-only context may be
read before a claim; stage role must match except for the configured coordinator.

Status/next query at most 21 project task records, emit at most 20 and a truncated
flag. Terminal stages come from configuration. Stopped tasks remain visible.
Only the latest evidence reference per kind is emitted with its revision/cycle;
no audit, launch or session history is loaded. JSON has a hard 16384-byte limit;
oversize fails before stdout is written. TASK narrows oversized project output.

Transition diagnostics consume task 05’s pure `evidenceReadiness` helper, the
same predicate used by Factory.advanceTask. No duplicate freshness logic.
Task and assignment cycle selectors normalize legacy missing cycles to one
without writes. Diagnostics do not establish content or authority readiness. In particular retained same-SHA evidence after rework is not a
fresh verdict. All candidates remain unverified until checked by the existing
state-machine/content-readiness owner. Task 05 owns that engine contract; this
change imports its helper and does not duplicate its fix. The existing independent acceptor owns content
readiness; coordinator observes and follows verified permitted transitions.

Project supervisor.threadId emits reportTo with the configured coordinator role,
separately from deliveryAuthority. Without a configured supervisor, reportTo
still names that role and does not invent a thread identifier.

Make runtime tracks all authored TypeScript runtime modules and compiler/package
inputs, including installation metadata. A stale input or missing emitted JS
rebuilds the runtime; current outputs are reused. Diagnostics stay on stderr.
The gates still run their full explicit build. No CLI framework or aliases.
