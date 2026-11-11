# Decision and phased contract

Source: https://github.com/maddevsio/project-24-7/issues/8 MAIN body. Reconciliation: issuecomment-6777681901. Historical assignment issuecomment-6776959867 named github-pilot-worker, cycle 1; it does not direct resuming that stopped worker. Publish actual T3 binding as the assigned worker's receipt, never manufacture an assignment.

## Phase 1: actual command delivery

`make pr-status PR=N FORMAT=markdown|json PROJECT=sample` reads GitHub only. `make pr-status-update PR=N PROJECT=sample` publishes the same Markdown, with a second observation guard and exact readback. No DB arguments. Native CI requires the configured name and github-actions app at exact head. Default project is sample; repository, body writer and stable outcome rows are project configuration. All configured rows persist, including missing evidence. Native CI and independent reviews are observations, never other-role verdicts authored by the worker. Acceptance remains unknown until the lifecycle decision contract exists. No overall-ready claim.

Managed markers are `<!-- project-24-7:readiness:start -->` / `end`. Human prose outside is byte-preserved. Absent section appends; malformed/duplicate markers fail closed. Read-only renderer never writes. Publisher verifies the authenticated login matches configured sole body writer, observes twice before mutation, skips identical output, updates only the PR body through the narrow endpoint, then reads back exactly. Concurrent edits/head changes abort; the GitHub API has no claimed transactional compare-and-swap. Unknown write outcome requires read/reconcile before explicit retry. API errors fail with a visible error and no cached success. No broad PATCH fallback.

Each row carries stable ID, meaning, explicit text+symbol status, evidence owner, full head SHA, cycle (unknown until canonical cycle observation), reference and next action. Rows use native exact-head CI/reviews only where configured; other outcomes remain unknown/pending, never inferred from a checkbox. No expanded legend is emitted. Templates are versioned in .github with realistic examples in docs, one framework. Fleet push SKILL lines 41–77 were read as reference only; no Fleet execution or inherited Fleet actions.

## Subsequent bounded phases

GitHub lifecycle commands will validate admission/dependencies/ownership; immutable assignment/decision comments carry repository, issue, request, role binding, snapshot/hash, exact SHA and work cycle. Same-SHA rework starts a new cycle; adjacent transitions retain applicable evidence. Changed MAIN requirements fail closed until explicit owner reconciliation. Next delivery is read-only task-status with bounded configured child issues, concrete wait/owner/next trigger and source timestamps/links. Remaining planned names: task-status-update, task-assign, task-reconcile, task-decision. These names are design only until implemented and tested. Do not advertise availability from this document.

Queue is a few real linked issues with header readiness/dependencies/owner/stop/next, RS/AC references to parent #8 and labels. Ready is not proof or a duplicate assignment trigger. Route updates through the implemented harness and assigned owners, with one writer per conflicting resource; missing commands become bounded owned tasks. PR7/10 get finishing links only; no duplicate implementation/assignment.

## Routing and safe restart

Coordinator capability detection uses configured topology, including renamed roles. Status/dispatch/steer/permitted transition/implemented publisher/schedule ownership/root routing/yield only. No implementation/domain analysis/review/acceptance/manual issue or PR assembly/broad PATCH fallback. Route missing tools as bounded work to an appropriate available or new owner, releasing conflicting writers before reassignment; do not revive a stopped worker. This is instruction/capability enforcement, not an OS sandbox.

Bound each reconciliation, dispatch eligible independent work, yield without waiting for all workers, and resume on replies. Inspect the existing owner-bound alarm and reuse it under current configuration and owner instructions, including the configured fallback cadence and stale-delivery bound if supported. Never replay launches/approvals/reports on stale reminders or create a duplicate schedule. No custom scheduler. SAFE-RESTART is written only after side effects settle: canonical facts, active owners, actual T3 references and one owned alarm with its actual state. Resume from fresh context in the same thread when authorized, without copying the transcript. Independent observer must record actual dispatch/yield/resume pass/fail; instruction tests alone do not prove live behavior. Current run's model is not changed by future root selection.

## Acceptance boundary

Exact final candidate needs make check with 100% statements/branches/functions/lines, JSCPD zero clones/dead code, independent review/acceptor and real CI. Current phase is not overall pilot readiness. Live pilot includes requirements edits, restart, same-SHA rework, fresh independent acceptance and prose preservation. After success, document removable SQLite-specific task/claim/evidence paths; deletion remains a later decision.

## Presentation reconciliation v2

Current MAIN icon correction reconciled in issuecomment-6778078815 (SHA-256 4de1a76298ef44057061a732d9b75350a4d1d852f38be074c10827a6c5de041f). Markdown statuses retain ✅ passed / ❌ failed / ⏳ pending / ⛔ blocked / ❔ unknown plus short explicit text. ASCII substitutes are not permitted. No expanded legend; readiness facts are unchanged by presentation. Frozen source changes require a new exact SHA, full gate and independent re-review.

## Read-only task status slice

`make task-status ISSUE=N FORMAT=markdown|json` reads current issue requirements,
all bounded canonical comments and configured child issues (#11–15 for #8).
Recognized marker records: assignment, requirements-reconcile, binding-receipt,
worker-progress. Only the configured GitHub body-writer account is trusted for
these initial pilot records; this is an explicit legacy intake convention, not
runtime-role authentication. Conflicting assignments or malformed marked records
fail closed. Structured worker progress describes reported work/stop/next trigger,
never independent acceptance. No assignment means unassigned/unknown, even if a
ready label or human header says running. Child progress is explicitly scoped to
the parent's existing owner, never a separate assignment invented by the renderer.

Requirements hash uses the exact MAIN body starting at one real `## Outcome and problem`
or `## Outcome` heading, outside code fences and HTML comments. The concise heading
requires nonempty outcome content before the next heading; comment-only content
does not qualify. Returned requirements retain their original bytes.
Managed header is excluded; history is not reverse-parsed as current authority.
Snapshots are SHA-256 checked. Latest matching owner/cycle reconciliation supersedes
the old snapshot without deleting it. Projection timestamps come from source
comment creation (not render time, labels, body edits or sync). Every wait reason,
owner and next permitted action/trigger names its source. Children remain bounded
by configuration and expose their own assignment uncertainty plus the parent's
reported slice blocker. Rendering creates no production state and writes nothing.

## Narrow coordinator profile (ROUTE-05)

Issue14 MAIN acceptance ROUTE-05 and snapshot reconciliation issuecomment-6778136549 declare a separate coordinator profile provider codex/model gpt-6.1-terra. Only the configured coordinator role uses it; shared default and specialist profiles remain unchanged. Configuration declares provider/model. The actual applied model and medium reasoning effort belong to T3 runtime; no thread reconfiguration, automatic adapter or options framework is added. Full candidate gate and actual CI remain required.

## Superseding product decision: managed BODY v1

MAIN issue8 AC22–24 and MAIN issue12's “Required completion contract: record → publish → readback” supersede the comments-as-event-log hypothesis. Ordinary process telemetry comments stop. Historical assignment/snapshot/binding/progress and review/finding comments remain provenance; ad-hoc COMMENTED acceptance JSON is never machine authority.

One bounded metadata schema in managed descriptions holds current requirements, primary and independent decision assignments, actual binding, latest worker result, exact-SHA/cycle/scope decisions and revocations, bounded prior requirement snapshots, and stable retry receipts. This is state in GitHub BODY, not a new event bus/store/framework. Task and PR views consume this same schema. The issue execution header and PR table remain projections. Legacy comments are read-only fallback solely before explicit owner-bound migration; canonical BODY takes precedence thereafter. No pilot SQLite records.

`make task-update ROLE=<trusted-startup-role> SESSION=<bound-session> INPUT=<request>` invokes an immutable role-bound GitHub-only tool process without opening Store. Reconcile migrates only the actual existing owner/binding or its configured unassigned child scope; it does not invent a coordinator assignment. Coordinator may assign independent decision scope or rework, never author specialist progress/reconciliation. `make task-decision ... INPUT=<request>` records/revokes own independently assigned decision. Acting role/session are startup identity, absent from tool payload. Targets name counterpart roles/sessions, not caller identity. Existing OS/shell bypass limits remain; no OS sandbox claim.

Result/decision operations persist a canonical result with pending publication receipt before publishing, reuse the existing bounded PR publisher, verify target readback, and confirm the receipt in BODY before returning success. Failure/uncertainty retains result and explicit pending retry ref; same request/actor/input resumes actual observations without duplicating verdict/cycle. A different payload under a reused request ID fails. Current head/cycle/requirements are rechecked; stale never becomes current success. GitHub updates are nontransactional, guarded by preflight and exact readback, without rollback/exactly-once claims. Native CI/review observations refresh on bounded event-driven commands; no daemon.

Review P1: parent declarations are separate from an independently assigned child's own blocker, next action, trigger and source timestamp. Review P2: canonical heading is an actual Markdown heading outside projections/fences, with exact snapshot bytes retained. Compact Markdown uses short next/owner/wait/trigger and child/title/state/owner/wait/next; shared references once and complete historical details collapsed/JSON. Historical alarm reports never become current native T3 facts. Quiet Make invocations reuse current dist and put builds on stderr. Root acceptance waits for one frozen checkout/SHA window; exploratory moving-checkout reads are not acceptance.

## Explicit general issue route and primary release

PR status, publication and delivery commands now require explicit `ISSUE` or
`CONTRACT`. Issue selection resolves its configured contract or shared
`taskDefaults`; it never falls back to unrelated pilot metadata. Both selectors
must agree. Task/update/decision routes use the same issue resolution. Missing
shared defaults fail closed, and missing ownership/evidence stays unknown.

Coordinator `release` records a typed stopped/completed disposition, reason and
native reference against exact primary ID/cycle/version. It retains bounded
assignment/report history, invalidates current primary/decision assignments, and
allows a later fresh-ID assignment in a new cycle. Actual legacy owner/binding
may be retired without resuming or impersonating it. This is an observed lifecycle
record, not automatic T3 introspection, issue closure or acceptance policy.
Native closed issue state is visible separately from criteria readiness.
