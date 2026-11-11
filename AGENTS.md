# Working on project-24-7

This repository owns a small production-process service around T3 Code. Read
README.md and docs/architecture.md before editing. Current approved GitHub tasks
and explicit manual reconciliation define work scope.
Use Makefile targets as the public interface. Work on feature branches and open
pull requests; never push ordinary changes directly to main.

The coordinator observes and advances production. It does not implement,
analyse or review project work. Specialists work in independent top-level T3
dialogs, may communicate directly with the user, and report structured outcomes.
Do not replace that interaction with parent-mediated subagent questions.

Every finished change MUST pass `make check`. The gate MUST include tests and
100% statements, branches, functions and lines coverage; JSCPD MUST report zero
duplicate findings; dead-code analysis MUST report zero findings. No threshold
relaxation, coverage ignores, test-only production facades, unused exports,
scanner suppressions or scan-scope evasion to clear a gate. Meaningful lifecycle,
restart, ownership and invalid-transition tests are required.

Primary behavior scenarios call owning functions or the CLI directly with
controlled process, filesystem and clock boundaries. Cover observable success,
failure, JSON output and ownership semantics without real Make/build/network.
Keep Make as a thin final wrapper with minimal real process smoke for wiring,
output and source freshness. Mocks must exercise real decisions rather than
return expected outcomes; do not add a parallel test-only implementation.

Role identity comes from trusted CLI startup role/session selectors, never a tool
argument. Commands enforce role, assignment ownership and state transitions.
Evidence names the exact task revision it verifies. No coordinator-authored
worker evidence or self-review acceptance. Persist state before side effects;
make retries explicit and avoid claiming exactly-once external execution.

OpenSpec describes development of this service; it is not its task source.
Do not add task-source integrations, model routing heuristics, a scheduler, an
agent loop, or a new UI without a separate requirement. T3 owns those runtime
features. Keep unknown capacity unknown. Never commit credentials or local state.

Durable coordinator entry: follow `docs/coordinator-entry.md` and generated
configured-role bootstrap. Reconcile → dispatch → yield; replies are primary.
Inspect the existing owner-bound alarm and follow current ownership and cadence
instructions. Route missing commands as bounded tasks to an appropriate available
or new owner; release conflicting writers first and do not revive stopped workers.
No manual issue/PR body fallback.

For the GitHub pilot worker completion route, follow `docs/worker-protocol.md`
from current assignment/context through result publication, CI, independent
decisions and guarded delivery. Authorized workers may explicitly execute the
harness-suggested CI command for their assigned candidate.
