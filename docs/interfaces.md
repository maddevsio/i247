# CLI details

`make help` lists supported commands and required inputs. `briefing` reads
configured role/project guidance without claiming work. Use explicit PROJECT
and consistent CONFIG; task JSON projectId must match. SESSION is the assigned
T3 thread ID, selected at trusted startup rather than inside operation input.

Every command defaults to compact text: summary first, one line per fact, and `next:` last.
Use `FORMAT=json` for complete machine-readable results, history and evidence.
`FORMAT=brief` and `FORMAT=markdown` are aliases for text. Long text fields retain
up to 300 Unicode characters with `… (full: FORMAT=json)`; reasons, blockers and
the final `next:` remain visible. Text has no serialized size rejection.
`make briefing ROLE=id PROJECT=id` shows role, project, allowed commands and context pointers. Missing facts remain unknown. `command-help` for task-update or
task-decision returns the executable input fields when composing those operations.
Writes check current ownership, version, requirements, candidate and work cycle.
One writer owns each conflicting body. Retain request identity for explicit retry;
readback confirms publication, not acceptance or exactly-once execution.

PR commands need both PR and ISSUE. CI observations must match the exact SHA,
configured workflow, current run attempt and required jobs; missing CI is not green.
See [worker protocol](worker-protocol.md), [manual CI](manual-ci.md) and
[verification](verification.md).

## Advisory capacity command

`make capacity [CONFIG=path]` is factory-wide and advisory. Unavailable or missing
observations stay unknown and never authorize a launch. See [capacity](capacity.md).
