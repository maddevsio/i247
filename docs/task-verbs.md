# Meaning-only write commands

Run these examples from your target checkout, or pass `--config PATH` to
select its configuration. The selected file supplies the project identity.

The compatibility publishers `pr-status-update`, `pr-check` and `task-deliver`
also require explicit trusted `ROLE` and `SESSION` (with `github.update` permission).
Environment variables do not select that identity; pass trusted startup flags.
Missing identity refuses before any GitHub observation or write, with exit 2 and
one stderr diagnostic containing the command to run:

```sh
i247 pr-status-update --role implementer --session actual-thread-id --pr 17 --issue 8
i247 pr-check --role coordinator --session actual-thread-id --pr 17 --issue 8 --sha full-head-sha
i247 task-deliver --role coordinator --session actual-thread-id --pr 17 --issue 8 --sha full-head-sha
```

Use the configured project and the actual bound thread as trusted startup
`ROLE` and `SESSION` on every write. Select a target with `TARGET_ROLE` and
`TARGET_SESSION`; those arguments never change the caller's identity.

```sh
i247 task-assign --role coordinator --session coordinator-thread --issue 8 --target-role implementer --target-session worker-thread
i247 task-start --role implementer --session worker-thread --issue 8
i247 task-impl --role implementer --session worker-thread --issue 8 --pr 17 --summary 'Implemented and verified the assigned criteria'
i247 task-assign --role coordinator --session coordinator-thread --issue 8 --target-role reviewer --target-session review-thread
i247 review --role reviewer --session review-thread --issue 8 --pr 17 --verdict approve --notes review.txt
i247 deliver --role coordinator --session coordinator-thread --issue 8 --pr 17
```

`task-status` and `handover` share a result/CI/decision summary and derive the next
action from the live candidate: resolve conflicts, obtain strategy-selected CI and record required decisions under the configured workflow, then guarded delivery.
Historical worker instructions remain in JSON as `reported`; they do not override
current evidence. A ready phase does not bypass the delivery gate.

Publish `task-impl` for the current head after the local gate and push. At the
configured CI stage, read `ci-status` and dispatch its suggested command once if
needed. A review stage with `requires: [TASK-IMPL]` permits independent review
after the current result and local check while CI runs. Add `TASK-CHECK` to that
list to require green CI before review; omitted prerequisites use preceding stages.
Delivery requires both current-head approval and current-base green
CI. On failure read the brief, fix and repeat the
validation chain. When explicitly waiting, add `--wait` to
`i247 ci-status --sha <full-head-sha> --ref <branch> --pr N`.
WAIT polls read-only for up to 30 minutes, shows
queued duration on stderr, and prints the normal result (including JSON when
requested); it exits 0 for success and 2 for failure, cancellation, timeout or
unavailable/stale evidence. It never dispatches CI. Follow the command printed
by `ci-dispatch`: for merge-result CI it includes the expected merge and base so
the wait stays bound to that dispatch even if the base moves.

The supervisor and configured coordinator can file approved tasks with `task-new`;
use trusted ROLE/SESSION selectors and the configured task template.

The harness derives the assignment, version, cycle, PR head SHA and request ID.
It publishes through the issue’s [active protocol storage](issue-protocol-comments.md)
and reads back. `task-impl`
records an owner declaration for owned result criteria; CI evidence comes from
`ci-status` observation and does not grant independent review or acceptance.
Independent decisions use one configured verb:

```sh
i247 decide --role acceptor --session acceptor-thread --issue 8 --pr 17 --verdict accept --notes acceptance.txt
```

`githubReadiness.decisions.<purpose>` selects roles, criterion, comment marker,
positive/negative verdict words, `required: all|any`, `kind` and guidance.
A role may serve several purposes. For such roles, `decide --purpose <purpose>`
selects the decision; `review` always selects review. Single-purpose roles may
omit `--purpose`. Assignment covers all configured purposes for the role, while
each decision records only its own criterion. Use `task-assign --purpose <purpose>`
to assign just one purpose, including separate agents with the same role. Earlier decisions must still pass
before recording later ones. By default one independent agent may record several
purposes on the same head; set `githubReadiness.allowSharedDecisionAgent: false`
to require separate agents. The implementer can never self-decide.
`review` remains an alias for
review roles; old `decisionRoles` configurations still load. `kind: human` is
reserved. With `required: all`, every active assigned role must publish a current
positive decision before delivery; `any` requires one current positive decision.

Decision NOTES support up to 16000 characters; larger notes are refused with the
limit and actual length (exit 2), before publication. Full NOTES stay in the PR
comment; issue metadata stores a summary of at most 500 characters and the comment
URL as evidence. Retry reuses the comment and its evidence receipt. The 65536-byte
metadata cap is enforced with an explicit exit-2 refusal before an oversized write.

Product acceptance runs the exact PR head as a user and checks every AC-NN.
NOTES must contain a nonempty `## Checked` section with commands and observations.
See [schema defaults](configuration.md#generated-schema-defaults) for `humanHandoff`. When true, NOTES also require a nonempty
`## For a human` section with a URL/command, manual steps and expected result.
Both sections are preserved in the PR comment. Reject with the failing AC-NN and
reproduction. Assignment of a later configured purpose refuses until earlier required decisions are published and positive for the live PR head, including assignment retries. Assign acceptors after review passes; deliver after all required
decisions. The command writes the header `<marker>: <VERDICT> @ <sha>` (with the
full head SHA) and the request marker. Write only the body in NOTES: findings /
`Checked` / `For a human`, as required; do not repeat the header or request marker.
The compatibility `task-decision` JSON interface remains available.

`review.txt` contains the review findings. The harness records the current-cycle
independent decision before publishing the PR comment. The command supplies the first line,
`Review: APPROVE @ <full-head-sha>` or `Review: CHANGES @ <full-head-sha>`.
Decision assignment scopes come from configured outcomes: `review` sources for
reviewers and `decision` sources for acceptance, independently of the primary scope.
`review` requires a published current-cycle decision covering a review criterion.
For an older reviewer assignment with the wrong scope, the coordinator releases
it with `task-release --target-role reviewer`, then assigns it again before review.

If publication fails, repeat the same command with the same notes and arguments.
It recovers the saved receipt and observes an existing matching comment before
posting again. A pending publication is superseded when its requirements or work cycle become stale, its PR head changes, or the PR closes or merges. Retrying a stale receipt persists retirement and refuses with the owner’s task-reconcile command. Superseded receipts remain visible in task and PR status, retain their decisions for the original SHA, do not block writers, and cannot be retried. Every successful metadata or body publisher persists observed retirement before its external side effects, including task-edit, task-ready and deliver. Restoring a prior head or reopening a PR cannot revive a retired request.

A write waits for another actor whose command receipt has started but not finished, including the interval after canonical persistence and before confirmed publication. The refusal names the actor alias, verb and request. Superseded publications do not retain admission. Pending publications retry in persisted request order: only the oldest may retry now, as named by task-status. Younger requests wait for it to finish. While a publication is pending, new requests on that issue are refused; the named owner must retry the original command. Review, decision and result retries retain the original candidate SHA. If the head changed, re-check the new head and provide a new scoped report instead of replaying the original evidence. Later configured decision purposes require earlier purposes to have published passing decisions for the same head.

Repeating an unfinished `task-new` recovers the open issue with the same title
and existing command digest before creating another issue. A matching finished
receipt returns the existing issue without another creation write. Unfinished commands
older than the 30-minute CI wait deadline retain admission and show their original
recovery instructions as stale. A verb refusal after a persisted start finishes
its command receipt with exit 2.

For the labels driver, a publication conflict names the existing issue and the
changed fields (`body`, `unrelated labels`, or both). Inspect the issue and its
unfinished receipt, then repeat the original `task-new` command. Recovery keeps
unrelated labels and body edits outside the original requirements. Changed or
unrecognizable requirements leave the receipt unfinished and name the same issue.

See the [owned-evidence decision](adr/active/owned-exact-revision-evidence.md)
for the publication and explicit-recovery boundary.

Before launching a specialist, read `i247 task-status --issue N
--next-alias <role>`. This read-only preview prints `<role>-<issue>`, with
`-c<cycle>` after the first cycle and `-<ordinal>` for decision replacements.
Launch with `delegate_task`, using that alias as its title and `clientRequestId`;
reuse it unchanged on launch retries. Then run `task-assign` with the returned
child session. The assignment records the same alias if ownership has not changed;
release an active assignment before replacing it. A child may briefly observe
Unassigned while assignment is in flight.

Optional top-level config `t3.environmentId` supplies
the environment for T3 links. With it set, task-status text adds a `thread:`
link. Other text identity fields show aliases; JSON retains the original thread identity.

```yaml
t3:
  environmentId: your-t3-environment-id
```

To release the current assignment of a role, use:

```sh
i247 task-release --role coordinator --session coordinator-thread --issue 8 --target-role reviewer
```

Release requires exactly one active assignment of the selected role. Reassign
only after release. A fresh primary assignment advances the work cycle;
independent assignments use the current primary cycle.

`deliver` publishes and checks current readiness, runs `gh pr merge` with
`--match-head-commit`, verifies the merged head, then closes and reads back the
issue. Missing criteria, independent decisions or configured CI block delivery.
On an uncertain merge or closure, repeat `deliver`; it observes the external
state before attempting another side effect. With `delivery.freshness: merge-result`, delivery requires green CI on the generated
merge with the current base; task-impl and independent decisions remain valid
for the unchanged head. Base movement retains the head evidence for task-impl and independent decisions. Guarded delivery obtains current-base CI for its selected candidate through the shared dispatch-and-wait path; other PRs do not request another run. Textual conflicts require
the implementer. With `head-contains-base`, an open PR behind its live base is
refused even with green head CI and decisions; the implementer merges the base,
reruns CI and publishes task-impl. Missing ancestry stays unknown in that mode.
It never bypasses GitHub guards.

Successful verbs exit zero with one `next:` line. Pass `--format json` for their
structured result. Expected role, ownership, argument and delivery refusals print one stderr line and
exit 2 without a stack trace. Unexpected failures retain their stack trace. The JSON
`task-update` and `task-decision` commands remain available for compatibility.

`i247 task-ready --role coordinator --session actual-thread-id --issue N`
recomputes an open task's native GitHub `blockedBy` dependencies. It refuses
incomplete native observations and lists open prerequisites. When all dependencies are closed, it adds `ready` before removing
`waiting`, verifies the labels, and supports explicit retries after uncertain
writes. Other labels are preserved; repeating a completed transition is a no-op.
`deliver` performs the same recomputation for open `waiting` dependents after
verified merge and issue closure, and lists the promoted issue numbers. Delivery is
recorded before promotion. A blocked promotion is reported as `promotion deferred`
with the dependent issue, reason and exact `task-ready` retry command; it does not
fail delivery. Retry that command after the blocker clears. Failed dependent
discovery also defers promotion and supplies a delivery retry command. Repeating `deliver`
observes the merge and closure, completes a missing delivery record and retries
waiting dependents without merging again. Closed merged tasks without that record
show `Delivered (record pending)` and the delivery retry command; supply the actual
coordinator thread as `SESSION`.
`task-status` includes dependency states in text and JSON. Dependencies are local
to the configured repository; missing source or failed reads never imply closure.

Native dependency admission reports readiness only. Resource conflicts, ownership and
runtime capacity remain separate checks before assignment.

After verified delivery, implementers, reviewers and acceptors run:

```sh
i247 task-cleanup --role implementer --session actual-thread-id --issue 8
```

Compatibility `task-update` worker writes also require the linked worktree,
using the invocation cwd.
The owner's `task-start` or `task-impl` records an ownership-bound checkout;
independent decision roles record theirs through `decide` or `review`. Run these
from the assigned linked worktree, or pass `--checkout <absolute-worker-worktree>`
when invoking trusted code from the verified runtime or clean main checkout.
`task-start`, `task-impl`, `review`, `decide` and `task-cleanup` accept the same
`--checkout path` selector as `verify`, defaulting to the current directory.
The selected path is checked against Git’s linked worktree list and must have its
own branch; `review` and `decide` also allow a detached linked worktree at the exact PR head being decided, whose cleanup removes only the worktree; selecting a path never changes assignment ownership. For example:

```sh
<verified-runtime>/bin/i247 --config /absolute/factory.yaml task-start --role implementer --session actual-thread-id --issue 8 --checkout /absolute/worker-worktree
<clean-main-checkout>/bin/i247 --config /absolute/factory.yaml decide --role acceptor --session actual-thread-id --issue 8 --pr 17 --verdict accept --notes /absolute/acceptance.txt --checkout /absolute/worker-worktree
```

The main checkout must have clean tracked files and HEAD equal to origin/main. The binding includes repository, issue,
assignment, trusted role/session, worktree path, directory identity and branch. Another checkout or
assignment cannot replace it. Legacy tasks without a binding require manual
reconciliation; cleanup never infers ownership from cwd alone.

`task-cleanup` verifies canonical ownership, the published PR's merge and issue
closure. It refuses dirty worktrees, changed or externally checked-out branches,
and local commits not demonstrably contained in the exact merged PR head.
Unknown commit ancestry also refuses with one stderr line and exit 2 before
removal. The main checkout and other agents' worktrees are protected.

Before either deletion, cleanup atomically stores its bound removal plan in the
git common directory under `factory-checkouts`. This is local state, never a
committed artifact. It removes the worktree, then the local branch, and verifies
both outcomes. A failure requires an explicit retry of the same command from
the surviving main checkout (use an accessible CONFIG path). The persisted plan
selects the original checkout and branch; retries refuse reused paths, changed
branches or a different delivered candidate. Completed retries print
`nothing to remove`, exit zero. `--format json` lists what this attempt removed.
The command removes the selected worktree, so run it last. After a partial
removal, omit CHECKOUT (or select the surviving main checkout) when retrying.
Git operations are not transactional and may complete before an error is seen;
readback and the saved plan reconcile these outcomes without guessing ownership.

`deliver` deletes the remote head through the GitHub API after verified merge,
then verifies absence independently of local branches. It does not use
`gh pr merge --delete-branch`, which can fail on a checked-out local branch and
skip remote deletion. Already absent, protected or fork branches receive a
one-line note; an unexpected failure or changed remote head stops delivery.

Coordinator launch settings come from the coordinator briefing’s launch table (JSON: `launch`). Use each role’s exact configured provider and model when starting its T3 dialogue, including the coordinator’s own profile. Pass effort and options through unchanged only when configured; preserve their absence and do not invent launch settings. The harness provides guidance and does not launch agents.

The factory configuration uses high effort for the implementer and medium effort for the reviewer and acceptor through the shared decision profile. The coordinator uses its own configured profile.
After requirements change, the current owner acknowledges them with
`i247 task-reconcile --role implementer --session actual-thread-id --issue N`.
Non-owners and unchanged requirements are refused; raw task-update reconcile remains supported.

Primary assignment requires `ready` and refuses `backlog`, `waiting` or missing
`ready` before any write. Decision assignments retain their existing rules.
`task-new` requires explicit `--priority <configured-name>` unless `--state backlog`;
backlog without priority leaves the native Priority field unset. `--state ready` is a creation alias
for `auto`. `task-new` and `task-edit` require an explicit
`--state auto|backlog` on every request. State is an enumeration, not a flag.
Auto computes ready/waiting from dependencies; backlog
sets only backlog. Edits preserve unrelated labels and set exactly one state label.
Backlog is never promoted by `task-ready` or delivery of a dependency.
Only the configured `supervisor` role with `github.update` permission may leave backlog:

```sh
i247 task-edit --role supervisor --session actual-thread-id --issue N --state auto
```

Malformed external issues without managed metadata require `--input-file <full-template.md>` containing all four task sections. The edit creates unassigned metadata and preserves unrelated labels; subsequent retries reuse its command receipt.

For state-only edits omit --input-file to keep the existing requirements. Requirements
edits still use --input-file. A coordinator editing backlog must pass --state backlog.

Canonical BODY persistence and compatibility publication hold a nonblocking Node directory
lock per repository and issue, shared across checkouts through the account cache.
The lock covers final observation, admission, PATCH and readback. A competing
local process is refused before writing and must explicitly retry its original
command. The holder records its PID and process start time. A dead holder is recovered
on retry; a live holder is never expired. This serializes cooperating writers on
one host. Writers on different
hosts or external GitHub clients still require operational single-writer routing;
GitHub BODY edits do not provide a cross-host compare-and-swap transaction.

`i247 deliver-queue --role coordinator --session actual-thread-id [--max n] [--issues 12,34]`
processes published approved candidates in configured native Priority rank order.
Unprioritized tasks follow configured priorities; ties use oldest completed approval and then
issue number. `MAX` limits candidate attempts, including skipped candidates; pending
publications are always reported separately with their owner and exact retry input.
Use `--issues` to restrict delivery to explicit issue numbers. Scoped batches stay within that selection while CI is queued.
Scoped delivery skips repository-wide PR label refresh and dependent promotion.
CRD can choose a new scoped batch or an individual `deliver` after a scoped batch is refused.
The command prints one line per item and a summary; `--format json` exposes the same facts.

With `head-contains-base`, the queue prepares behind-base candidates with Git object commands, without changing
the working tree or index. It fetches the observed head and default-branch revision,
uses `merge-tree` and `commit-tree` for a clean two-parent factory commit, and refuses
conflicts with the assigned owner and manual merge commands. Immutable plan files
bind the repository, PR, branch, original head, base and prepared commit.
Recovery discovers plans by stable repository, PR, branch and original-head identity,
including older files named with the base. Advancing main does not discard a saved
base or candidate. Push rejection names the assigned owner, PR
and exact task-status command; every retry observes the live head before any push. A complete
plan is published atomically before an exact `--force-with-lease` push. Reruns reuse
that commit and observe a completed push before repeating an external operation.
Changed PR heads, forks, drafts, invalid plans and nonempty remerge diffs fail closed.
The default branch is observed anew for each item, since every delivery can advance it.

`delivery.queue` also configures `stateDirectory` (relative to
project root), `gitTimeoutMs`, `commitAuthorName` and `commitAuthorEmail`.
Their defaults are [generated from code](configuration.md#generated-schema-defaults). Keep the state directory across restarts and do not
commit its files. Git credentials and the working tree stay outside the plans.

With `merge-result` freshness, the queue leaves the PR branch unchanged
and obtains CI for the current merge result. `delivery.strategy: serial`
tests one decided PR at a time. `batch` builds an ordered merge chain, up to
`delivery.batch.max`, and tests that candidate once. Before each merge the
queue rechecks the member heads, decisions and live base. It verifies the actual
tree against the corresponding tested prefix before advancing. Each delivered
member records the batch candidate, CI run and position. Follow the queue's
next action if the batch no longer matches or CI fails.

The [i247 check workflow](../.github/workflows/check.yml#L15) declares the
`candidate_batch` dispatch input for the ordered PR list. Its run name also uses
`base_short_sha` to identify the batch base. A consumer workflow with an older
dispatch contract may reject those inputs after the queue has published its
`i247/batch/<sha>` ref. After an explicit dispatch rejection, confirm that the
ref still points to the exact batch SHA and that GitHub created no run. Dispatch
the configured check workflow once on that ref, using its supported head
identity inputs `expected_sha`, `candidate_short_sha` and `candidate_ref`.
Omit batch-only inputs that the workflow rejects. Confirm green exact-head CI
for that SHA and rerun the same issue selection against the unchanged base.
The queue observes the existing run before dispatching.

After preparation the queue re-observes the live head and existing scoped readiness.
Missing carry-over reports the same specialists and their re-check commands. Exact-head
CI is observed once: green is reused, an existing run is pinned and waited on, and
only a confirmed no-run observation permits a dispatch. A `.dispatch` intent file in
the existing state directory is created exclusively and flushed before that call.
Reruns with an intent only observe CI; even a failed or uncertain dispatch call is
never automatically repeated. Keep these files across restarts. An interrupted call
can leave an intent without a run; its absence is uncertain execution, not permission
to dispatch again. Reconcile manually with the CI operator if discovery times out.

Queue waits use `ciPollIntervalMs` and `ciWaitTimeoutMs`
(see [schema defaults](configuration.md#generated-schema-defaults))
under `delivery.queue`. The existing `gitTimeoutMs` also bounds the
workflow dispatch process. Each subsequent CI observation waits the configured
interval; polling pins the discovered run and never dispatches. Failed, stale,
unavailable or timed-out CI is listed with the owner and exact next command while
later items continue. Successful CI is passed through the existing readiness and
delivery publishers without repeated CI discovery in the same operation. Readiness
publication records carried decisions with their original SHA and evidence owners.
Reruns observe existing merge and closure results before repeating delivery effects.

`--format json` retains the same per-item outcomes and summary; queued CI progress
goes to stderr. Follow the [owned-evidence decision](adr/active/owned-exact-revision-evidence.md)
for resource ownership and explicit recovery.

Supervisor and the configured coordinator can record factory defects:

```sh
i247 finding --role coordinator --session actual-thread-id \
  --class race --title 'Concurrent publication' --input-file finding.md --fixed-by '#123'
```

Input contains the four nonempty sections from
[the finding template](../.github/ISSUE_TEMPLATE/finding.md): Evidence, Impact,
Immediate correction, Permanent fix. `findingClasses` in the project config
validates classes before GitHub writes; see the
[generated default classes](configuration.md#generated-schema-defaults). The verb matches findings of the same title and class across open and closed
issues. A title without a class prefix is stored as Finding [class]: title.

Without ROW, the command adds a problem row; PROBLEM defaults to TITLE. With
--row N it appends an occurrence and evidence to that row and reopens it in fixing.
With --row N --status fixing|verifying|closed it advances exactly one lifecycle step.
Creating a finding or appending an occurrence requires text (`--text` or
`--input-file`) with the same four evidence sections. A row status update
(`--row N --status S [--fixed-by #N]`) may omit text; supplied text is validated
and recorded as status evidence. Cells escape
pipes and line breaks so evidence cannot create extra table rows. Existing rows
and surrounding evidence remain intact. FIXED_BY supplies fix references.

Setting verifying is the supervisor assertion that the fix is in every runtime and the
triggering path has run live; supplied text documents that evidence. The timestamp is
retained in the row. Closing requires a full 24 hours since that assertion and the
last occurrence. A verifying row can be attested again with --status verifying, including legacy
rows without a verification timestamp; this starts a fresh quiet day. The class issue stays open while any row is not
closed, closes when the final row closes, and reopens on recurrence. Historical
manual row evidence remains unchanged.

Legacy finding issues can carry older lifecycle prose that closes a row once the
fix is live without the current quiet day. The rule above is authoritative:
preserve that history, and do not rewrite historical rows or change closure code
to reconcile the prose. The supervisor updates current occurrences through
`i247 finding`.

Updates persist body and issue state together, check the original body before
writing, and verify readback. They never post occurrence comments or automatically
retry uncertain writes. Inspect GitHub before explicitly retrying after a failure.

`i247 task-new ... --found-in '#142'` adds validated discovery provenance in the task text.
Board lists open findings with their problem rows and counts. A closing suggestion
requires every row to be closed and a quiet day; closed fix tasks alone do not
establish runtime verification. No live findings are modified by tests.

Priorities may be plain names (legacy list order, with no special permissions) or
objects with `name`, numeric `rank` (higher first), `blocksOtherDeliveries`,
`ciPrecedence`, `useCapacityReserve` and `urgentMessages`. Omitted switches are false; omitted ranks
use list position. Rank ties retain configuration order, before dependency/age
ordering. Board, coordinator briefing and delivery queue share this ranking.
Task order follows the project's `priorities`.

The [generated built-in priorities](onboarding.md#5-create-the-first-approved-task)
record ranks and privilege switches. Installation choices are shown in
`i247.bootstrap.yaml`. Use critical for a broken critical path of the product
or factory cycle, not urgent features. Customize rank and switches in project
configuration; plain `critical` alone grants no special behavior.

An open task with `blocksOtherDeliveries` blocks ordinary delivery until it is
closed or its priority is lowered with `task-edit`. Blocking tasks do not block
each other. Implementation, review and acceptance can continue. Board and
briefing show this gate first on ordinary PRs. Delivery re-observes open tasks;
there is no timeout that lifts the gate.

`i247 ci-dispatch --pr N --sha full-sha --ref branch` exposes the existing
queue dispatch without waiting. `ci-status` prints this command for missing CI;
`deliver-queue` calls the same function and then waits. Both reuse exact-head
green or pending evidence and persist a durable dispatch intent before writes.

For `ciPrecedence`, that single path refuses ordinary dispatch while an open
priority PR's current head lacks green CI. Priority PRs do not block each other.
Before priority dispatch it cancels identified queued ordinary PR runs,
rechecking that they have not started. Unknown ownership and running checks
remain untouched. Cancelled and failed runs recover through the same precedence-aware
`ci-dispatch` command, with a separate intent bound to the prior run and attempt.
The queue waits for fresh run evidence rather than treating the displaced run as
the recovery result. Keep dispatch intents across restarts. A persisted
`cancellation-pending` phase allows an explicit retry of cancellation. Before
requesting the workflow, the intent atomically becomes
`workflow-request-uncertain`; retries then observe without repeating that request.
Legacy intents without a phase remain uncertain and require reconciliation.

`urgentMessages` allows steer for messages assigning, unblocking or reporting on tasks
of that priority. Briefing derives the allowed priority names from configuration.

`useCapacityReserve` permits assignment below the project's GitHub reserve.
GitHub's actual rate-limit refusal remains the hard floor; no numeric floor is
introduced. Other priorities still stop at the reserve; unknown capacity remains
unknown.

`task-edit` requires `--state auto|backlog` for every edit, including metadata-only
edits. Omission refuses without writes and names the current state and allowed
values. Use `--state backlog` to park or keep a task in backlog. `--state auto`
recomputes ready/waiting from native dependencies; only the supervisor may leave
backlog. Text and JSON output name the resulting state and dependency reason,
including dry runs.

See [native metadata](native-metadata.md) for option mappings and explicit relation edits.

## Stalled tasks and triage

Project `tasks.stall` threshold defaults are
[generated from the schema](configuration.md#generated-schema-defaults).
Board and task-status derive counters from retained managed metadata without extra
GitHub requests. Own returns count published failed review/acceptance decisions.
External returns count recorded re-checks or revocations of passed decisions
on a different head, unless the previous head received a failed decision. This
approximates external causes and does not prove a main merge caused the change.
A changed head alone does not count until a re-check or revocation is recorded.
History is bounded; missing old events are not reconstructed.

On a stall signal, follow the selected concise advice. Advice is advisory only;
an operator records a decision through the existing command:

```sh
i247 task-triage --role coordinator --session actual-thread-id --issue 8 --action keep --reason 'Priority remains justified'
```

Coordinator or supervisor may record `reprioritize`, `restart`, `split` or `keep`.
Every action records the reason, actor and counters, and resets the observation
window. `keep` remains quiet until another threshold crossing. Triage changes no
ownership, priority or scope automatically; follow their existing commands.
`ageHours` and `since` describe the current observation window, starting at
assignment or the latest matching triage. `totalAgeHours` always starts at the
assignment: triage never reduces total elapsed task age. JSON identifies the
window with `ageBaseline: assignment|triage`.

Configure [concise advice](configuration.md#stalled-task-advice) under
`tasks.stall.advice`; the detector thresholds above remain authoritative. CLI,
board and scheduled views consume the same projected task facts. Scheduled
recipients use existing configured audiences and bindings. Unchanged advice is
quiet; first crossing, a new level or material blocker/reaction change may notify.
Supervisor views include the recorded triage action/reason and next expected
proof. A reaction outcome stays `unknown` until a subsequent published, current
passed worker result supplies evidence; `progress-observed` describes that
reported result and grants no review, acceptance or delivery authority.

## Short PR bodies

PR publication owns four sections: Summary, Evidence, Notes and Final acceptance.
The issue owns the Readiness table in a separate managed block outside the
requirements. Publication leaves the Acceptance criteria text and every AC intact;
Readiness is excluded from the requirements hash. Task results, independent decisions, delivery and subsequent
task-impl proof updates refresh it through the supported publishers. The PR lists
only per-criterion evidence for the requirements it covers. Evidence labels follow
the URL kind: `run 123`, short commit SHA, `src/file.ts@sha`, `#8`, or `#8 comment`.
Links generated by the publisher use the configured repository.
The Readiness table follows the managed issue's AC list. Missing current-head AC
evidence stays in progress; worker verification does not grant independent acceptance.
Publish optional notes and per-AC evidence with the implementation declaration:

```sh
i247 task-impl --role implementer --session worker-thread --issue 8 --pr 17 \
  --summary 'The publisher now produces a short PR body.' --notes 'Independent decisions pending.' \
  --ac-evidence '[{"id":"AC-01","status":"verified","evidence":["https://github.com/org/repo/actions/runs/1"],"remaining":""}]'
```

Each row accepts status `verified`, `in-progress` or `failed`, evidence links and
remaining work / owner. Prefix `remaining` with `[gates]` only when the sole remaining work is current result, CI, review and acceptance. Publication verifies these marked pending rows once all required current outcome facts pass. Unmarked rows, including post-landing live measurements, remain unchanged. Verified rows require evidence. Unknown or duplicate AC IDs
refuse. JSON requests use the same `ac-evidence` JSON string flag value.
`githubReadiness.prBody.summaryLimit` and `notesLimit` bound worker prose in
characters; the [publisher](../src/pr/pr-publication.ts) owns fallback limits
and the [schema](../src/config/config.ts) owns bounds. Refusals name the limit.
Full revision identifiers remain in machine evidence; PR presentation uses short IDs.

## Local role handover

Handover checkpoints live in the managed installation state under
`state.directory`. Plain reads and records use that local store without calling
GitHub. If configuration validation reports an obsolete top-level `handover`
key, remove the entire key from your configuration file.

Any configured role can record with trusted startup identity:

```sh
i247 handover record --role supervisor --session actual-thread-id --text 'Key facts, decisions in flight, observations, open questions and next triggers'
i247 handover read --role supervisor --session successor-thread-id --format json
```

The outgoing agent records before replacement. The successor reads briefing,
then handover. Read returns the latest checkpoint per role and session and a
pointer to `i247 board`. Plain `i247 handover` is a read alias. Add `--inventory`
to fetch open issue inventory from GitHub. Checkpoints provide context. Use
`i247 task-status --issue N` for current ownership, prerequisites and workflow evidence.

When a project defines `workflow`, primary assignment must name an owner of its
initial stage. Decision assignment and recording require the preceding stages'
result, CI and independent decision evidence for the candidate. Published evidence
and proven base-merge carry-over retain their existing authority rules.

Tool hints and decision prerequisites read the resolved workflow from its initial
stage, visiting transitions in declaration order once per stage. Already visited
return edges do not add prerequisites; failed evidence and existing rework/cycle
commands handle returns. Transition `when` and stage `entry` text remain guidance,
not executable expressions. Stage IDs, role IDs and decision registry insertion
order do not define the sequence. Projects without a workflow retain their
existing configured outcome and decision ordering.
