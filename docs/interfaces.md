# CLI details

Use `i247 <verb> --help` / `--schema` for entry points, inputs and
the existing task-update/task-decision schemas.
The [write-command reference](task-verbs.md) retains trusted identity and lifecycle
behavior; per-verb registrations provide shared metadata.

`i247 help` lists supported commands and required inputs. `briefing` reads
configured role/project guidance without claiming work. Use a consistent configuration. The projectId in low-level task operation JSON must match its configured id. SESSION is the assigned
T3 thread ID, selected at trusted startup rather than inside operation input.

Every command defaults to compact text: summary first, one line per fact, and `next:` last.
Use `--format json` for complete machine-readable results, history and evidence.
`--format brief` and `--format markdown` are aliases for text. Long text fields retain
up to 300 Unicode characters with `… (full: --format json)`; reasons, blockers and
the final `next:` remain visible. Text has no serialized size rejection.
`i247 briefing --role id` shows role, project, allowed commands and context pointers. Missing facts remain unknown. `command-help` for task-update or
task-decision returns the executable input fields when composing those operations.
Writes check current ownership, version, requirements, candidate and work cycle.
One writer owns each conflicting body. Retain request identity for explicit retry;
readback confirms publication, not acceptance or exactly-once execution.

`task-status` text uses the current owner/cycle start receipt for its in-progress
phase and observes exact-revision CI when a current result exists. The JSON
projection retains the underlying execution and historical report facts.
`review` and `decide` require a task-impl for the candidate head; otherwise they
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

The supervisor and configured coordinator create tasks only through `task-new`:

```sh
i247 task-new --state auto --role coordinator --session actual-thread-id \
  --title "Bounded task" --input-file task.md --priority medium --depends '#12,#14' --dry-run
```

`--input-file` contains the four sections in the [task template](../.github/ISSUE_TEMPLATE/task.md),
in order, without front matter, header tables or HTML comments. All sections need content.
Acceptance criteria are unchecked checklist items with sequential, unique `**AC-NN**`
codes starting at `AC-01`. The final criterion names the configured local gate
(`make check` or `make quick`), green CI `check` on the head SHA, and independent review.

Optional `--parent '#N'`, `--depends '#N,#M'` and `--blocks '#N'` set native sub-issue
and dependency relations. References must resolve to issues in the configured
repository. `--type` selects an enabled organization type, default `Task`.
Priority uses the organization field; see [native metadata](native-metadata.md).
All validation and reference reads finish before creation.
The label is `ready` when all dependencies are closed (including no dependencies),
otherwise `waiting`. Later label promotion is outside this command.

Section headings use the project's `language`: English for `en`,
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

With `--dry-run --format json`, the result omits `issue` and `url`, adds `dryRun`,
and includes the reviewed body and native intent:

```json
{"dryRun":true,"label":"ready","repository":"owner/name","body":"...","native":{"type":"Task"},"next":"Inspect the body below; run without --dry-run to create the issue."}
```

The label can be `ready`, `waiting` or `backlog` (with `--state backlog`). JSON dry
run also includes `body` and `native` intent. Creation starts with a safe waiting
or backlog label. Native metadata writes and their readback precede admission
and receipt completion. After an uncertain failure, inspect GitHub before retrying.
The installation records the creation attempt before the Issue POST and binds the
returned number after confirmation. On retry that binding selects the existing
Issue. A lost response with no confirmed number requires operator inspection.
[Issue event recovery](issue-protocol-comments.md#recovery-facts)

## Editing task requirements

The coordinator can replace an existing managed task's requirements. Every edit
requires `--state auto|backlog`: choose `backlog` to keep a parked task in backlog,
or `auto` to recompute readiness from dependencies (only the supervisor may leave
backlog). Omitting state refuses without writes and names the current state:

```sh
i247 task-edit --role coordinator --session actual-thread-id \
  --issue 117 --state auto --input-file updated-task.md --dry-run
```

Creation and editing use the same four-section input format. Native metadata
switches can be edited independently; omitted values are preserved, while `—`
clears a relationship. Never-assigned tasks can be edited before assignment.
The installation retains the active assignment, command receipts and published
evidence. An uncertain edit leaves the receipt available for explicit retry
with the original input. The accepted requirements digest stays unchanged
until reconciliation. Read `task-status` to see whether the current description
matches it. [Issue event recovery](issue-protocol-comments.md#recovery-facts)

Dry run prints the resulting body without writing. Remove `--dry-run` to edit;
`--format json` includes the complete body and dry-run flag. Invalid input
produces a one-line refusal and exit 2.
The command checks the configured body writer, re-reads before the PATCH, and
verifies readback. These checks cannot make GitHub writes transactional; no write
is retried automatically. Inspect the issue after an uncertain failure before retrying.
Native metadata is read back before completing the edit; state labels are recomputed
from native dependencies. Comments and PR bodies are outside this operation.

## Advisory capacity command

`i247 capacity --role id --session actual-thread-id [--config path]` is factory-wide and advisory. Unavailable or missing
observations stay unknown and never authorize a launch. See [capacity](capacity.md).

Task creation accepts `--state ready|auto|backlog`; omitted state and `ready` use
`auto` dependency readiness. Non-backlog creation requires explicit `--priority <name>`
from the configured priorities; omission is refused before any write. Backlog may
omit priority and then leaves the native Priority field unset.

Task editing requires an explicit `--state auto|backlog` on every edit. Omission
is refused without writes and names the current state and allowed values. Auto
computes ready/waiting from native dependencies; backlog ignores readiness.
Other values are refused before writes. Editing sets one state label and keeps
unrelated labels. Only `--role supervisor` may move an existing backlog task to auto:
`i247 task-edit --role supervisor --session actual-thread-id --issue N --state auto`.
Omit --input-file for a state-only edit retaining the current requirements.

i247 reads literal flag values directly, with no Make or shell interpolation inside
the launcher. Quote values for your calling shell. Use `--summary 'text'` and
`--title 'text'`; `--notes` and `--input-file` remain paths read by their owning
commands. Single-line title validation still applies. For multiline content use
the existing input files or whole-request `--input file.json|file.md|-`. JSON and
front matter plus Markdown use the same production request schema; see
[request encodings](#cli-migration-and-request-encodings).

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

`finding` records process defects using evidence supplied to the CLI and a
project's `findingClasses` allowlist. It matches open `finding` issues by exact
title and class; otherwise it creates a new issue. See the
[finding command and publication recovery rules](task-verbs.md).
`task-new --found-in '#N'` adds a `Found in` reference; `task-edit` accepts and retains
that optional row after `Blocks`. Finding references do not change dependency
readiness.

### Issue images

`i247 task-status --issue N` reports `attachments: N` from the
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

## Configuration validation

Run `i247 config check [--config path]` before using a configuration. It validates
all projects with the existing schema, role/profile and decision outcome references,
and context paths resolved relative to each project root. No project selector is required.

Text diagnostics name the config field path, problem, expected value and a correct
example. `--format json` returns `{ "valid": true, "problems": [] }` on success;
invalid configurations return `valid: false` and problems with `path`, `problem`,
`expected` and `example`, exiting with code 2. Config loading in other commands
uses the same diagnostic formatter.

Add `--bindings` to observe configured GitHub labels, native Priority values,
the resolved delivery branch, provider accounts and available quota data. The
same command accepts `--config PATH` pointing to a draft before the first Git
commit. A missing named branch includes a suggested default-branch SHA when
GitHub supplies one. Checks read external state and return partial observations
when an adapter fails.

With valid local configuration, JSON adds a `bindings` array. Each entry has
`kind`, `path`, `value`, `status`, and a stable `reason` code. Status is
`confirmed`, `missing`, `incompatible`, or `unknown`. Profile entries identify
the provider and model and report observed catalog membership where supported.
Quota and proposed candidate profile entries are advisory. Exit 0 means required
bindings are confirmed. Exit 2 means a confirmed problem, even when some
observations are unknown. Exit 3 means required bindings remain unconfirmed and
there are no confirmed problems.

Use `i247 conflict-hotspots --since 1d` to count files touched by manual
merge resolutions in local Git refs. It counts each file once per two-parent
merge and sorts by count, then path. Use `--format json` for structured counts.

## Command registration

Each `src/commands/<verb>/entry.ts` registers its verb. The command catalog
uses the registration for help, schema and execution. Flags, JSON and Markdown
input share validation. Markdown maps scalar front matter and the body to
the same request shape, using the registered body field. New verbs use
verb-scoped flags. See [repository quality rules](code-quality.md) for placement.

## Progress and command discovery

Long commands report phases, elapsed time and wait heartbeats on stderr. Use
`--quiet` to suppress progress, including dependency installation; for Make setup
use `I247_QUIET_PROGRESS=1 make setup`. Stdout and JSON results stay unchanged.

Use `i247 help --role implementer` for role-relevant tools and stage guidance,
or `i247 help --all` for the full catalog. Add `--issue N` to
show only the current workflow stage’s verbs for that role, with a one-line reason. `command-help` requires an explicit role.
Task creation requires explicit `--state auto|backlog` (`ready` remains an alias for `auto`).
Task editing also requires an explicit state. Use `--state auto` to recompute
readiness from the current task facts or `--state backlog` to return the task to
the backlog. For automation, check `i247 <verb> --help` for supported input
modes and `i247 <verb> --schema` for request fields. Markdown input is available
only where the command registers a body field.

Commands print compact text by default; use `--format json` for complete machine-readable facts.
`--format brief` and `--format markdown` are text aliases. `briefing` replaces the former bootstrap command.

Standalone HTML output has been removed. See [CLI output compatibility](output-formats.md) for the removed interfaces and supported alternatives.

## Command examples

Run these examples from the target checkout or pass `--config PATH` to select it
explicitly. Replace example issue, PR and SHA values with your assigned task and candidate.

| Command | Purpose |
| --- | --- |
| `i247 briefing --role implementer` | Read role and project context |
| `i247 finding --role coordinator --session actual-thread-id --class race --title "Defect" --input-file finding.md` | Record a factory finding or append an occurrence |
| `i247 task-new --state auto --role coordinator --session actual-thread-id --title "Bounded task" --input-file task.md --priority medium` | Create a task through the validated template |
| `i247 task-status --issue 65` | Read owner, blockers and next action |
| [Meaning-only write commands](task-verbs.md) | Assign, start, report, review, release and deliver |
| `i247 review --role reviewer --session thread --issue 65 --pr 123 --verdict approve --notes notes.md` | Publish the role’s configured independent decision |
| `i247 pr-status --pr 123 --issue 65` | Read PR readiness |
| `i247 ci-status --sha full-sha --pr 123 --ref feature-branch` | Observe candidate CI and suggested action |
| `i247 pr-check --role coordinator --session actual-thread-id --pr 123 --issue 65 --sha full-sha` | Check delivery prerequisites |
| `i247 task-deliver --role coordinator --session actual-thread-id --pr 123 --issue 65 --sha full-sha` | Evaluate the delivery gate |
| `make check` | Run all quality gates |

## CLI migration and request encodings

Migration for running agents (#286): factory Make targets have been removed.
Use `<checkout>/bin/i247 <verb> --flag value` or the package-installed `i247`.
For live writes use `<runtime>/bin/i247`; continue using `make setup`,
`make check` and the hosted `make ci-check` entry point. Pass `--role` and
`--session` explicitly; environment variables do not select identity. Text now
travels directly in flags (`--summary 'text'`, `--title 'text'`); existing
Markdown/operation file inputs use `--input-file`. Caller cwd is preserved, and
`--checkout` remains available for an explicit worker checkout.

Existing legacy storage is reused in place; new installations use i247. See
[rename compatibility](adr/active/i247-compatible-rename.md) for runtime, cache and lock fallback.

Each verb accepts the same request through flags or `--input request.json`.
Use `--input -` to read a JSON object from stdin. JSON keys match flag names;
number selectors use decimal strings, and switches use booleans. Keep trusted
`--role` and `--session` in startup flags. Do not mix request flags or positionals with JSON.
`--config`, `--format` and `--quiet` may remain startup flags if absent from the object.
Use the startup `--quiet` flag to suppress dependency-bootstrap progress too.
`i247 <verb> --schema` prints payload and JSON output schemas; trusted identity
stays in startup flags. For configured decision verdict enums, include
`--role` and the selected `--config` when requesting the schema;
`--help` and `command-help <verb>` derive parameters from the input schema.

For reads: `i247 task-status --issue 287 --format json`.
For text writes:

```sh
printf '%s\n' '{"issue":"287","pr":"123","summary":"Verified result"}' |
  i247 task-impl --role implementer --session "$T3CODE_THREAD_ID" --input -
```

`review` and `decide` accept inline `text` instead of a `notes` path.
`task-new`, `task-edit`, `finding`, `task-update` and `task-decision` accept
inline `text` instead of `input-file` (operation JSON is a string for the latter two).
Existing file flags remain supported. Text is the default output; `--format json`
selects machine output (`brief` and `markdown` remain text aliases).

Long-text verbs (`review`, `decide`, `task-impl`, `task-new`, `task-edit`,
`finding`) also accept YAML front matter followed by a Markdown body:

```markdown
---
issue: "289"
pr: "123"
---
Verified the assigned criteria with current evidence.
```

Save this as `result.md` and run `i247 task-impl --role implementer
--session "$T3CODE_THREAD_ID" --input result.md`. The body maps to `summary`
for `task-impl`, and `text` for the other verbs; `--help` and `--schema`
include each verb's body field and example. Body bytes after the closing
`---` line are preserved, including leading/trailing whitespace and line endings.
Front matter accepts scalar values only; quote numeric IDs because the shared
schema requires decimal strings. Boolean switches use YAML booleans. Duplicate
keys, aliases, all explicit YAML tags, nested values and body fields in front matter refuse.
Keep role/session in startup flags. File extensions do not select the encoding:
a leading `---` line detects Markdown; otherwise input is JSON. Use
`--input-format json|markdown` to select explicitly, including with `--input -`.
Prefer front matter + Markdown for long text and JSON for short requests.

## ADE session bindings

`i247 state bind` records the observed session for a role. Use the native ID
as `--value` and in `--session` or `--target-session` where the verb calls for that
identity. The normalized session contains `backend` and `sessionId`. Existing T3
bindings with only `threadId` read back as T3, and T3 pins and retained
`t3-thread://` links remain readable.

```json
{"backend":"t3","sessionId":"<thread-id>"}
```

For Orca, include `session` in the existing `--placement` object. Use
`{"kind":"standalone","role":"coordinator","session":{"backend":"orca","sessionId":"<id>","surface":"chat"}}`
for a local native chat whose effective profile is confirmed by Orca. For a supervised worker:

```json
{
  "kind": "delegate",
  "role": "implementer",
  "parentRole": "coordinator",
  "parentThreadId": "<creator-session-id>",
  "task": "1106",
  "session": {
    "backend": "orca",
    "sessionId": "<assignee-session-id>",
    "surface": "terminal",
    "launchRef": {"id": "ctx_<dispatch>", "lookupId": "task_<orca-task>"}
  },
  "orca": {
    "workCycle": 1,
    "sha": "<full-launch-sha>",
    "checkout": "/absolute/worker/worktree",
    "branch": "refs/heads/feature"
  }
}
```

The existing `parentThreadId` field holds the native parent session ID for
the selected backend. `launchRef.id` is the dispatch ID. `lookupId` is the Orca
task ID used to retrieve that dispatch. Keep both along with the expected
repository, role, issue, cycle and SHA in the launch handoff. Independent
decision workers use `branch: null` and a separate checkout at the candidate head.

An accepted launch remains pending until the dispatch has a native assignee ID
and the exact worker and checkout can be read back. Its reported launch mode
must match the binding surface. A terminal handle alone
cannot establish assignment. On mismatch, reconcile the named fact against the
existing receipt. For a lost response, use `orchestration request-show --request
<id>` or replay the same known request. Without a request ID, inspect the
existing Orca task with `dispatch-show`, then check the exact dispatch with
`worker-show` before considering a replacement. An absent receipt or unknown
liveness leaves placement unresolved. After a known chat reset, re-brief and
bind explicitly.
