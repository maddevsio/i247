# CLI details

The compatibility publishers `pr-status-update`, `pr-check` and `task-deliver`
also require explicit trusted `ROLE` and `SESSION` (with `github.update` permission).
Make's default coordinator/operator values do not establish that identity.
Missing identity refuses before any GitHub observation or write, with exit 2 and
one stderr diagnostic containing the command to run:

```sh
make pr-status-update PROJECT=example ROLE=implementer SESSION=actual-thread-id PR=17 ISSUE=8
make pr-check PROJECT=example ROLE=coordinator SESSION=actual-thread-id PR=17 ISSUE=8 SHA=full-head-sha
make task-deliver PROJECT=example ROLE=coordinator SESSION=actual-thread-id PR=17 ISSUE=8 SHA=full-head-sha
```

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

`task-status` text uses the current owner/cycle start receipt for its in-progress
phase and observes exact-revision CI when a current result exists. The JSON
projection retains the underlying execution and historical report facts.
`review` and `decide` require a task-result for the candidate head; otherwise they
refuse with exit 2 before recording a decision. Publication conflicts name the
changed facts and retain the same-request retry route. Decision verbs print progress
to stderr and derive their next action from the remaining candidate blockers. CI
and its diagnostic artifact are observed once per verb call; each explicit retry
gets fresh observations. PR head and publication facts are still rechecked.
Replacement assignments within a cycle append an ordinal, such as reviewer-8-2
or reviewer-8-c2-2. Use the recorded task-assign alias for the thread title.
Verb schema help refuses on one line with exit 2; make help lists verb parameters.
Workers direct questions to their coordinator via t3_thread_send.

PR commands need both PR and ISSUE. CI observations must match the exact SHA,
configured workflow, current run attempt and required jobs; missing CI is not green.
See [worker protocol](worker-protocol.md), [manual CI](manual-ci.md) and
[verification](verification.md).

## Creating tasks

The supervisor and configured coordinator create tasks only through `task-new`:

```sh
make task-new PROJECT=example ROLE=coordinator SESSION=actual-thread-id \
  TITLE="Bounded task" INPUT=task.md PRIORITY=medium DEPENDS='#12,#14' DRY_RUN=1
```

`INPUT` contains the four sections in the [task template](../.github/ISSUE_TEMPLATE/task.md),
in order, without front matter or HTML comments. The header table is optional; when included,
its references must match PARENT, DEPENDS and BLOCKS (omitted parameters mean —). All sections need content.
Acceptance criteria are unchecked checklist items with sequential, unique `**AC-NN**`
codes starting at `AC-01`. The last criterion requires `make check` and CI `check`
to be green on the head SHA, with independent review.

Optional `PARENT='#N'`, `DEPENDS='#N,#M'` and `BLOCKS='#N'` populate the three
header rows; omitted references become `—`. References must resolve to issues in
the configured repository. All validation and reference reads finish before creation.
The label is `ready` when all dependencies are closed (including no dependencies),
otherwise `waiting`. Later label promotion is outside this command.

Header fields and section headings use the project's `language`: English for `en`,
Russian for `ru`, English for other languages. Input accepts the selected headings
or their English equivalents; prose remains as supplied in the project's language.
Russian sections are `## Проблема / цель`, `## Входит в задачу`,
`## Не входит в задачу`, `## Критерии готовности`, in that order.

`DRY_RUN=1` validates without a GitHub write; text output includes the complete
rendered body. Remove it to create the issue; text reports the issue URL and label.
`FORMAT=json` returns only the creation facts and existing next guidance:

```json
{"issue":90,"url":"https://github.com/owner/name/issues/90","label":"ready","repository":"owner/name","next":"Read task-status for the created issue before assigning work."}
```

With `DRY_RUN=1 FORMAT=json`, the result omits `issue` and `url` and adds `dryRun`:

```json
{"dryRun":true,"label":"ready","repository":"owner/name","next":"Inspect the body below; run without DRY_RUN=1 to create the issue."}
```

The label can be `ready`, `waiting` or `backlog` (with `STATE=backlog`). JSON
contains no raw GitHub payload or rendered body; use text dry run to inspect the body.
Creation is a single POST with no automatic retry: after an uncertain failure, inspect GitHub before invoking creation again.
The creation POST includes a started command receipt in the managed metadata block.
Until GitHub returns its issue number, the receipt uses issue `0`; readers accept
that temporary binding only for an unfinished creation in the same repository.
After the POST returns, creation binds the returned issue URL and number, records
finish time and exit `0`, and verifies the completion PATCH by readback. If the
POST or completion is uncertain, inspect the created issue; the command never
repeats the POST automatically. Requirement edits preserve these receipt bytes.

## Editing task requirements

The coordinator can replace an existing managed task's requirements:

```sh
make task-edit PROJECT=example ROLE=coordinator SESSION=actual-thread-id \
  ISSUE=117 INPUT=updated-task.md DRY_RUN=1
```

Creation and editing use the same input format: four sections with an optional
header table. Editing preserves the existing task header; an included input header
must match it. Never-assigned tasks created by task-new can be edited before assignment.
The command preserves existing receipt values, assignments, cycle, results and
decisions, and retains the execution section bytes. It adds a command receipt
before editing requirements and records its end and exit 0 after edit readback.
An uncertain write leaves the saved receipt available for explicit retry with
the original input; retries retain its start time. New transitions use the
source metadata version, so restoring earlier requirements starts a fresh
receipt instead of reusing an earlier completed edit. The receipt includes the
original shell-quoted recovery command. The requirements snapshot stays unchanged,
so `task-status` reports previous-requirements evidence until supported reconciliation.

Dry run prints the resulting body without writing. Remove `DRY_RUN` to edit;
`FORMAT=json` includes the complete body and dry-run flag. Missing or malformed
managed metadata and invalid input produce a one-line refusal and exit 2.
The command checks the configured body writer, re-reads before the PATCH, and
verifies readback. These checks cannot make GitHub writes transactional; no write
is retried automatically. Inspect the issue after an uncertain failure before retrying.
Labels, comments and PR bodies are outside this operation.

## Advisory capacity command

`make capacity [CONFIG=path]` is factory-wide and advisory. Unavailable or missing
observations stay unknown and never authorize a launch. See [capacity](capacity.md).

Task creation accepts `STATE=ready|auto|backlog`; omitted state and `ready` use
`auto` dependency readiness. Non-backlog creation requires explicit `PRIORITY=<name>`
from the configured priorities; omission is refused before any write. Backlog may
omit priority and then receives no priority label.

Task editing accepts `STATE=auto|backlog`, default `auto`. Auto
computes ready/waiting from header dependencies; backlog ignores readiness.
Other values are refused before writes. Editing sets one state label and keeps
unrelated labels. Only `ROLE=supervisor` may move an existing backlog task to auto:
`make task-edit PROJECT=example ROLE=supervisor SESSION=actual-thread-id ISSUE=N STATE=auto`.
Omit INPUT for a state-only edit retaining the current requirements.

Make transports factory parameters as literal environment data. SUMMARY and TITLE
are read by the CLI through the internal `--make-env` switch; NOTES and INPUT
remain file paths and their contents are read by the owning command. Shell
metacharacters and Make dollar expressions in these values are not evaluated.
Existing command validation still applies, including single-line task titles.
Quote values when invoking Make so the calling shell also treats them as data;
for multiline content, prefer an environment variable or the existing input file.

## In-flight command receipts

`task-status` exposes `commands` in JSON with the original actor alias, role,
session, verb, issue, candidate, start, end and exit. Text shows
`in flight: <alias> <verb> since HH:MM` (UTC) until the receipt has an end.
Completed receipts show their end timestamp and exit code. Older receipts
without command metadata remain readable and do not imply a running command.
Unfinished receipts and their referenced evidence are protected by the bounded
history rule; completed unreferenced receipts may be pruned at the 30-entry cap.

Task creation and requirement edits use these receipts, as does the canonical
publication path for assignments, starts, results and decisions. The start is
saved before publication; uncertain publication leaves the receipt unfinished
for explicit retry. Decision verbs complete after their comment and evidence
publications return. Receipts report persisted command observations; they do
not establish the state of a T3 thread. Assignment guards, stale detection and
delivery identity propagation are tracked separately in #161.

## Factory findings

`finding` records process defects using the dedicated finding template and a
project's `findingClasses` allowlist. It matches open `finding` issues by exact
title and class; otherwise it creates a new issue. See the
[finding command and publication recovery rules](task-verbs.md).
`task-new FOUND_IN='#N'` adds a `Found in` reference; `task-edit` accepts and retains
that optional row after `Blocks`. Finding references do not change dependency
readiness.

### Issue images

`make task-status PROJECT=example ISSUE=N` reports `attachments: N` from the
issue and all observed comments using GitHub's `full+json` HTML. To inspect
images, rerun immediately with `ATTACHMENTS=/absolute/worktree/.state/attachments`.
The read-only command downloads signed image URLs with Node and prints each
local path with its body/comment ID, author and creation time. JSON output has
an `attachments` object with `count` and `files` (path and source); signed URLs
are never printed. Existing files are preserved and each download gets a unique
filename. Limits are 100 images, 10 MiB per image and 50 MiB per invocation;
comments retain the existing 1000-record observation bound. Downloads time out
after 30 seconds. Failures exit 2 with one sanitized error
line; previously completed files remain available. Rerun the same status command
to refresh expired URLs. No GitHub changes are made.
