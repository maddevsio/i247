# CLI details

Use the generated [command catalog and available operation schemas](reference/commands.md)
for entry points, inputs and the existing task-update/task-decision schemas.
The [write-command reference](task-verbs.md) retains trusted identity and lifecycle
behavior until #287 provides shared metadata.

`i247 help` lists supported commands and required inputs. `briefing` reads
configured role/project guidance without claiming work. Use explicit PROJECT
and consistent CONFIG; task JSON projectId must match. SESSION is the assigned
T3 thread ID, selected at trusted startup rather than inside operation input.

Every command defaults to compact text: summary first, one line per fact, and `next:` last.
Use `--format json` for complete machine-readable results, history and evidence.
`--format brief` and `--format markdown` are aliases for text. Long text fields retain
up to 300 Unicode characters with `… (full: --format json)`; reasons, blockers and
the final `next:` remain visible. Text has no serialized size rejection.
`i247 briefing --role id --project id` shows role, project, allowed commands and context pointers. Missing facts remain unknown. `command-help` for task-update or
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
Verb schema help refuses on one line with exit 2; i247 help lists verb parameters.
Workers direct questions to their coordinator via t3_thread_send.

PR commands need both PR and ISSUE. CI observations must match the exact SHA,
configured workflow, current run attempt and required jobs; missing CI is not green.
See [worker protocol](worker-protocol.md), [manual CI](manual-ci.md) and
[verification](verification.md).

## Creating tasks

The configured coordinator creates tasks only through `task-new`:

```sh
i247 task-new --project example --role coordinator --session actual-thread-id \
  --title "Bounded task" --input-file task.md --priority medium --depends '#12,#14' --dry-run
```

`INPUT` contains the four sections in the [task template](../.github/ISSUE_TEMPLATE/task.md),
in order, without front matter or HTML comments. The header table is optional; when included,
its references must match PARENT, DEPENDS and BLOCKS (omitted parameters mean —). All sections need content.
Acceptance criteria are unchecked checklist items with sequential, unique `**AC-NN**`
codes starting at `AC-01`. The last criterion requires `make check` and CI `check`
to be green on the head SHA, with independent review.

Optional `--parent '#N'`, `--depends '#N,#M'` and `--blocks '#N'` populate the three
header rows; omitted references become `—`. References must resolve to issues in
the configured repository. All validation and reference reads finish before creation.
The label is `ready` when all dependencies are closed (including no dependencies),
otherwise `waiting`. Later label promotion is outside this command.

Header fields and section headings use the project's `language`: English for `en`,
Russian for `ru`, English for other languages. Input accepts the selected headings
or their English equivalents; prose remains as supplied in the project's language.
Russian sections are `## Проблема / цель`, `## Входит в задачу`,
`## Не входит в задачу`, `## Критерии готовности`, in that order.

`--dry-run` validates without a GitHub write; text output includes the complete
rendered body. Remove it to create the issue; text reports the issue URL and label.
`--format json` returns only the creation facts and existing next guidance:

```json
{"issue":90,"url":"https://github.com/owner/name/issues/90","label":"ready","repository":"owner/name","next":"Read task-status for the created issue before assigning work."}
```

With `--dry-run --format json`, the result omits `issue` and `url` and adds `dryRun`:

```json
{"dryRun":true,"label":"ready","repository":"owner/name","next":"Inspect the body below; run without --dry-run to create the issue."}
```

The label can be `ready`, `waiting` or `backlog` (with `--state backlog`). JSON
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
i247 task-edit --project example --role coordinator --session actual-thread-id \
  --issue 117 --input-file updated-task.md --dry-run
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
`--format json` includes the complete body and dry-run flag. Missing or malformed
managed metadata and invalid input produce a one-line refusal and exit 2.
The command checks the configured body writer, re-reads before the PATCH, and
verifies readback. These checks cannot make GitHub writes transactional; no write
is retried automatically. Inspect the issue after an uncertain failure before retrying.
Labels, comments and PR bodies are outside this operation.

## Advisory capacity command

`i247 capacity --role coordinator --session <thread> [--config path]` is factory-wide and advisory. Unavailable or missing
observations stay unknown and never authorize a launch. See [capacity](capacity.md).

Task creation accepts `--state ready|auto|backlog`; omitted state and `ready` use
`auto` dependency readiness. Non-backlog creation requires explicit `--priority <name>`
from the configured priorities; omission is refused before any write. Backlog may
omit priority and then receives no priority label.

Task editing accepts `--state auto|backlog`, default `auto`. Auto
computes ready/waiting from header dependencies; backlog ignores readiness.
Other values are refused before writes. Editing sets one state label and keeps
unrelated labels. Only `--role root` may move an existing backlog task to auto:
`i247 task-edit --project example --role root --session actual-thread-id --issue N --state auto`.
Omit INPUT for a state-only edit retaining the current requirements.

i247 reads literal flag values directly, with no Make or shell interpolation inside
the launcher. Quote values for your calling shell. Use `--summary 'text'` and
`--title 'text'`; `--notes` and `--input-file` remain paths read by their owning
commands. Single-line title validation still applies. For multiline content use
the existing input files. Whole-request JSON input belongs to #287.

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
`task-new --found-in '#N'` adds a `Found in` reference; `task-edit` accepts and retains
that optional row after `Blocks`. Finding references do not change dependency
readiness.

### Issue images

`i247 task-status --project example --issue N` reports `attachments: N` from the
issue and all observed comments using GitHub's `full+json` HTML. To inspect
images, rerun immediately with `--attachments /absolute/worktree/.state/attachments`.
The read-only command downloads signed image URLs with Node and prints each
local path with its body/comment ID, author and creation time. JSON output has
an `attachments` object with `count` and `files` (path and source); signed URLs
are never printed. Existing files are preserved and each download gets a unique
filename. Limits are 100 images, 10 MiB per image and 50 MiB per invocation;
comments retain the existing 1000-record observation bound. Downloads time out
after 30 seconds. Failures exit 2 with one sanitized error
line; previously completed files remain available. Rerun the same status command
to refresh expired URLs. No GitHub changes are made.
