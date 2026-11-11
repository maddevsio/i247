# Reading a production task

Use the current issue body as the human task specification and run
`make task-status ISSUE=<number> FORMAT=json` for canonical ownership, scope,
cycle, dependencies, waiting reason and next action. A historical owner named
in prose is not an active assignment. Read the returned criteria before assigning
work; use `make command-help COMMAND=task-update ROLE=coordinator PROJECT=sample`
for the executable input schema.

The issue template provides a header for dependencies and readiness, separate
implementation and acceptance checklists, and a bounded outcome. GitHub labels
help discover tasks; they do not prove readiness or admission. Preserve managed
metadata when editing the human specification, then reconcile changed requirements
through the harness.

The original pilot is tracked by #8 and its children #11–15. Their historical PR
references are provenance, not instructions to restart retired workers. New small
tasks should name their own inputs, outputs, conflicting resources and checkpoint.
Run independent tasks in parallel and deliver each verified PR separately.
