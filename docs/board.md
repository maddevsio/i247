# Project board

`i247 board --project example` prints a read-only project overview. Select another
configuration with `--config path`; `--format json` includes full titles, candidate
SHAs, dependencies and the existing PR readiness projection.

Each open issue has a row with its labels, canonical owner, execution phase,
linked open PR, configured criterion marks and one next action with its actor.
Stage values and stage counts cover only started work: an issue needs a
recorded start, substantive execution progress, a canonical result or a linked
candidate PR before its configured stage is shown. A wait or checkpoint record
alone is not active work. Assigned, ready and backlog issues that have not
started keep no stage, so the configured initial stage is never used as a
fallback for unstarted work. Text and JSON output retain those tasks, their
priority, PR and next action.

Readiness and lifecycle labels are an independent dimension. `ready`, `waiting`
and `backlog` describe admission and queue state; `waiting` may already be
started and keeps its evidenced stage. Label counts and stage counts can
therefore overlap and must not be summed as disjoint totals.
The actionable list is a projection of the current observation, not a persisted
change history. It does not grant delivery permission: use guarded `deliver`
with current independent evidence.

The board reads one bounded issues collection (including closed dependencies),
one bounded open PR collection, and configured CI per unique candidate head.
Collections use at most ten pages of 100 entries. Each GitHub response is bounded
to 16 MiB; an oversized page fails with an explicit incomplete-observation error
without returning a partial board. Record-count truncation also fails explicitly.
PRs link through canonical result evidence or a closing reference in their body.
Multiple candidates require reconciliation. Legacy comment-only assignments are
not fetched per issue; inspect `task-status` before assigning a legacy task.
Missing dependency facts, result declarations and decisions stay unknown.

The command does not publish, write project state, dispatch CI or schedule work.

Base ancestry remains unknown in the board snapshot. Inspect `pr-status` for a
selected candidate before delivery; guarded delivery observes current ancestry.
The board does not add a comparison request for each open PR.

Standalone `board --format html` output has been removed. Use text or JSON; see
[CLI output compatibility](output-formats.md).
