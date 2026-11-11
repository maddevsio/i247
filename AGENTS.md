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
