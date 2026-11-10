# Decision and phased contract

Source: https://github.com/maddevsio/project-24-7/issues/8 MAIN body. Reconciliation: issuecomment-6777681901. One owner/writer: github-pilot-worker under existing assignment issuecomment-6776959867, cycle 1. Publish actual T3 binding as the worker's receipt, never manufacture another assignment.

## Phase 1: actual command delivery

`make pr-status PR=N FORMAT=markdown|json PROJECT=sample` reads GitHub only. `make pr-status-update PR=N PROJECT=sample` publishes the same Markdown, with a second observation guard and exact readback. No DB arguments. Native CI requires the configured name and github-actions app at exact head. Default project is sample; repository, body writer and stable outcome rows are project configuration. All configured rows persist, including missing evidence. Native CI and independent reviews are observations, never other-role verdicts authored by the worker. Acceptance remains unknown until the lifecycle decision contract exists. No overall-ready claim.

Managed markers are `<!-- project-24-7:readiness:start -->` / `end`. Human prose outside is byte-preserved. Absent section appends; malformed/duplicate markers fail closed. Read-only renderer never writes. Publisher verifies the authenticated login matches configured sole body writer, observes twice before mutation, skips identical output, updates only the PR body through the narrow endpoint, then reads back exactly. Concurrent edits/head changes abort; the GitHub API has no claimed transactional compare-and-swap. Unknown write outcome requires read/reconcile before explicit retry. API errors fail with a visible error and no cached success. No broad PATCH fallback.

Each row carries stable ID, meaning, explicit text+symbol status, evidence owner, full head SHA, cycle (unknown until canonical cycle observation), reference and next action. Rows use native exact-head CI/reviews only where configured; other outcomes remain unknown/pending, never inferred from a checkbox. No expanded legend is emitted. Templates are versioned in .github with realistic examples in docs, one framework. Fleet push SKILL lines 41–77 were read as reference only; no Fleet execution or inherited Fleet actions.

## Subsequent bounded phases

GitHub lifecycle commands will validate admission/dependencies/ownership; immutable assignment/decision comments carry repository, issue, request, role binding, snapshot/hash, exact SHA and work cycle. Same-SHA rework starts a new cycle; adjacent transitions retain applicable evidence. Changed MAIN requirements fail closed until explicit owner reconciliation. Next delivery is read-only task-status with bounded configured child issues, concrete wait/owner/next trigger and source timestamps/links. Remaining planned names: task-status-update, task-assign, task-reconcile, task-decision. These names are design only until implemented and tested. Do not advertise availability from this document.

Queue is a few real linked issues with header readiness/dependencies/owner/stop/next, RS/AC references to parent #8 and labels. ready is not proof or a duplicate assignment trigger. Root writes none; worker is sole queue writer. PR7/10 get finishing links only; no duplicate implementation/assignment.

## Routing and safe restart

Coordinator capability detection uses configured topology, including renamed roles. Status/dispatch/steer/permitted transition/implemented publisher/schedule ownership/root routing/yield only. No implementation/domain analysis/review/acceptance/manual issue or PR assembly/broad PATCH fallback. Missing tools route to the existing worker-owned gap. This is instruction/capability enforcement, not an OS sandbox.

Bound each reconciliation, dispatch eligible independent work, yield without waiting for all workers, and resume on replies. Root disabled the owner-bound alarm after eight accumulated ticks; workers continue. No enable/reset now, no replay of launches/approvals/reports on stale reminders. Root later decides reuse of the SAME alarm ID with ~15-minute fallback and stale-delivery bound if supported. No custom scheduler. SAFE-RESTART is written only after side effects settle: canonical facts, active owners, actual T3 references and one owned alarm with disabled state. Root later requests fresh context in the SAME thread; never new top-level/copy transcript/reset now. Independent observer must record actual dispatch/yield/resume pass/fail; instruction tests alone do not prove live behavior. Current run's model is not changed by future root selection.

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

Requirements hash uses the exact MAIN body starting at `## Outcome and problem`.
Managed header is excluded; history is not reverse-parsed as current authority.
Snapshots are SHA-256 checked. Latest matching owner/cycle reconciliation supersedes
the old snapshot without deleting it. Projection timestamps come from source
comment creation (not render time, labels, body edits or sync). Every wait reason,
owner and next permitted action/trigger names its source. Children remain bounded
by configuration and expose their own assignment uncertainty plus the parent's
reported slice blocker. Rendering creates no production state and writes nothing.

## Narrow coordinator profile (ROUTE-05)

Issue14 MAIN acceptance ROUTE-05 and snapshot reconciliation issuecomment-6778136549 declare a separate coordinator profile provider codex/model gpt-6.1-terra. Only the configured coordinator role uses it; shared default and specialist profiles remain unchanged. Configuration declares provider/model. The actual applied model and medium reasoning effort belong to T3 runtime; no thread reconfiguration, automatic adapter or options framework is added. Full candidate gate and actual CI remain required.
