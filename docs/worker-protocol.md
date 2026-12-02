# Worker protocol

When the review stage requires only the published implementation, publish the current-head `task-impl`
after the local check and let independent review proceed while exact-candidate CI
runs. A changes verdict returns work to the same implementer without waiting for
the old run. The corrected head needs its own result, independent review and CI.
Omitting stage prerequisites keeps preceding CI before review. Adding the CI outcome to review prerequisites preserves existing
evidence; delivery still requires current-head approval and green current-base CI.
This project's tracked review policy disables base-merge carry-over, so even a
clean base merge needs a fresh review of the new head in either mode.

The supervisor and configured coordinator create tasks only through `i247 task-new`, which enforces
the [task template](../.github/ISSUE_TEMPLATE/task.md). See [creation inputs](interfaces.md#creating-tasks).
Write issues, PRs, review comments, commits and docs in the project's configured
`language` (see [schema defaults](configuration.md#generated-schema-defaults)), as shown by `briefing`. Reply and agent-channel languages come from role configuration in the briefing; see
[Communication](principles.md#communication).

1. Run `i247 briefing --role implementer`, then
   `i247 task-status --issue N --format json`. Read the issue and current
   assignment. Use the same selected config and actual assigned SESSION throughout.
   Missing ownership or required facts go to the coordinator; never guess them.
2. The launch brief must pass an explicit worker worktree cwd (including OpenCode);
   state that cwd from the first command and never edit the primary checkout.
   Create a feature branch. Keep one writer per conflicting checkout, file set or
   PR body. Work within the assigned scope; do not revive stopped workers.
3. Use the [meaning-only write commands](task-verbs.md) to record starts, results,
   independent reviews, assignments, releases and guarded delivery. That guide is
   the command reference, including trusted identity, aliases and retry behavior.
   For a delegate, the configured parent registers the actual child, parent and
   task placement with `i247 state bind`. Wait for confirmed assignment and
   placement, then run `i247 task-start` yourself with your assigned session
   and worktree before implementing.
   These are owner reports, not independent acceptance; missing facts stay unknown.
4. Implement, run the project's configured local gate in its root, push and
   open a PR to the default branch with `Closes #N`. Record the local result
   for that SHA and require the project's configured CI gate on the exact
   candidate. Preserve the project's quality thresholds and required checks.
   For changes to i247 itself, see the [factory quality rules](code-quality.md).
5. After the local gate passes and you push, publish your own scoped result for
   the current PR head using the linked command reference. Publish while CI is
   pending. For the standard “CI green; independent review; product
   acceptance” AC, use `status: in-progress` and
   `remaining: "[gates] CI green; independent review; product acceptance"` only
   when gates are the sole remaining work. Leave other pending work, including
   post-landing live measurements, unmarked. Publication exit 0 confirms readback, even while
   delivery is pending. Repeat the same meaning-only command after an uncertain
   publication; never replace an uncertain operation with a new request.
6. Observe CI at its configured workflow stage, following briefing and task-status
   prerequisites. Read CI guidance from `pr-check` or `ci-status`. Reuse exact-SHA
   green. If no run exists, an authorized worker runs the suggested dispatch once.
   Yield while CI is queued or running. Green CI for the same head admits independent
   review with the existing result. On failure read the `ci-status` brief, fix, run
   the configured local gate, push and publish the new head’s result.
   Never cancel running PR checks by hand, including runs that look hung: status
   commands only observe, and configured job and step timeouts end stuck work.
   Inspect failures before retrying. Status commands do not start CI.
7. Follow the configured workflow's stages, owners and prerequisites shown by
   briefing and task-status. Each assigned independent decision owner reads their
   role's briefing (including matched ADRs), checks the exact candidate and
   publishes their own decision through the linked command reference. Use the
   configured decision guidance and verdicts. The author and coordinator cannot
   supply specialist verdicts.
8. After independent decisions and CI, the authorized coordinator uses guarded
   delivery from the command reference. Resolve blockers with their owners.
   A changed head SHA needs current evidence and independent decisions again.
   With merge-result freshness, base movement requires only merge-result
   CI; unchanged-head task-impl, review and acceptance remain valid.
9. Verify merge and issue closure. Close only completed scope; keep partial work
   open with an owner and next action. Report PR URL, head SHA, checks and blockers
   to the coordinator. Publication or closure alone does not prove acceptance.

Release and reassignment rules are documented in the same command reference.

A published independent decision can remain valid after a base-branch merge when
Git reaches the exact approved commit through first-parent base merges only,
proving the task commit IDs are unchanged, and every merge has an empty remerge diff. Status names the original approved
SHA; receipts retain that SHA, cycle, ownership and requirements. Delivery still
requires green CI on the new head. Each configured decision can set
`carryOverOnBaseMerge: false` (see [schema defaults](configuration.md#generated-schema-defaults)). Missing local Git objects fail closed;
fetch the PR and base history before observing carry-over. New task commits never
carry decisions. When a merge has a nonempty remerge diff, status provides the exact
`git range-diff` and `git show --remerge-diff` commands naming every non-clean merge for a narrow independent
re-check. Pending or superseded publications never become published decisions.

Follow the [verified live-runtime decision](adr/active/verified-live-runtime.md)
for fixture isolation and trusted live publication. Use the verified runtime
command shown by briefing or the permitted clean primary checkout.
Pass `--checkout /absolute/worker-worktree` to checkout-bound verbs when running
trusted code with `<runtime>/bin/i247` or `<clean-main-checkout>/bin/i247`; see the command reference.
Reads remain available from development checkouts. Runtime activation records
the smoke-verified revision;
old installations need an explicit runtime update before publishing.

Keep short PR context in Summary and Notes. Put long explanations and operator-facing
instructions (such as cleanup commands) in an issue comment and link it from Notes.
The publisher refuses extra PR sections: move their content to Notes or an issue
comment before retrying publication. The four PR sections are Summary, Evidence,
Notes and Final acceptance; Readiness lives in the managed issue block.

Managed metadata preserves unknown fields when reading and rewriting records. A newer
`schemaVersion` can be observed, but any rewrite refuses with
`metadata written by a newer factory; update the runtime`. Update the runtime rather
than removing unknown data or retrying with branch code.

Projects may configure `githubReadiness.stateLabels` with the six PR states and
label names/colors (see the factory config). Existing PR observations supply label
membership; publishers use resolved current-head outcome rows, including decision
carry-over, and preserve unrelated labels. A label write has no extra observation
or readback. Missing labels are created on first-use validation failure, then the
same write is retried. Other failures propagate through existing publication retry
handling. `pr-status` reports expected/current labels and drift; its suggested
`pr-status-update` command repairs drift through the existing authorized publisher.

Projects may configure `githubReadiness.issueStateLabels.in-progress` with
`name` and `color` (the factory config uses `in-progress`). Primary assignment and
release synchronize this issue label from persisted ownership; independent
decision assignments do not change it. Delivery removes it after verified issue
closure. A closed issue observed during synchronization also loses the label.
Unrelated labels are preserved. The shared PR label writer creates missing labels
on first use; issue synchronization verifies membership by readback. After a
failure, retry the same assign, release or deliver command to repair stale labels.
External issue closure is reconciled on the next such command; no watcher runs.

After verified delivery, the publisher invalidates base-related labels on other
open PRs targeting the delivered base. A closing issue in the same repository
must carry a published i247 receipt for that PR number. A bounded GraphQL query
observes up to 100 PRs, 10 labels and the first closing issue per PR. Incomplete
PR or label connections refuse before label writes. The query budget is two
estimated primary GraphQL points and at most 1200 connection nodes, enforced by
the delivery budget test. The [GitHub cost estimate](https://docs.github.com/en/graphql/overview/rate-limits-and-query-limits-for-the-graphql-api#predicting-the-point-value-of-a-query)
counts 1 PR connection plus 100 label and 100 closing issue connections, divided by 100 and rounded,
with a minimum of 1 point.
One aliased mutation request adds `needs-update` and removes other managed state
labels only where needed, preserving unrelated labels. The new base commit is
absent from other PR heads immediately after delivery, including PRs with unknown
mergeability. Their next own publication recomputes exact readiness. The refresh
reads issue bodies to identify publication receipts and writes only PR labels.
Transient refresh failures after merge and closure preserve successful delivery and
its durable record, and print a one-line warning with the pr-status-update recovery
command for affected open PRs. An issue-label synchronization failure instead names
the same deliver command, which repairs the closed issue label before refreshing
other PRs. Explicit delivery retries also reobserve labels
and repair drift. Other partial GraphQL failures retain their diagnostic.

A refused merge reports completed write requests and the uncertain merge attempt
for that invocation. Read `task-status` and the PR before retrying `deliver`;
completed readiness publication and pending merge-verification intent are not
proof of a merge or issue closure. Missing OAuth `workflow` scope is refused
before delivery writes when workflow files change. Refresh the credentials as
instructed and retry the same command. Tokens without OAuth scope headers still
rely on GitHub's permission enforcement at merge time.

GitHub can regenerate its merge commit after a refused merge, even with unchanged
head and base. Exact merge-result CI then correctly requires a new observation;
the previous tested commit does not prove the regenerated commit. Keep the
head-bound result and independent decisions. Run `ci-status` with `--sha`, `--pr`
and `--ref`, follow its explicit `ci-dispatch` suggestion if needed, then retry
`deliver` after green. Do not repair managed metadata manually.

## Example implementation route

For example, after bootstrap, read issue 65 and its assignment with
`i247 task-status --issue 65 --format json`. Create a feature branch,
make the change, run the configured local gate, push and open a PR to main with `Closes #65`.
Use the [write command reference](task-verbs.md) to publish your result under the current assignment, then observe CI for the full
pushed SHA. Run the suggested CI command once if no run exists. Yield
while CI is pending. The current result and green CI admit independent review of that SHA. The reviewer
starts the PR comment with `Review: APPROVE|CHANGES @ <sha>` and records their own
assigned decision. Follow [worker protocol](worker-protocol.md) through
acceptance, guarded merge and issue closure; a green check alone is not acceptance.

Keep one writer per conflicting checkout, file set and PR body. Do not restart
stopped workers. Use the actual assigned T3 thread ID as `SESSION`; role selection
is a trusted local operator boundary, not authentication against shell users.

## Observed CI and approved scope

Read JSON status as the CI result; command exit success alone does not prove CI success. Configured contract selectors
and required checks govern readiness. Supervisor handles current user-approved GitHub
tasks and explicit manual reconciliation within the delegated product scope.
See [coordinator entry](coordinator-entry.md) for routing policy.


## Issue discussion and contract evidence

Implementers and reviewers read the issue body and current comments before working. Use `gh issue view N --repo OWNER/REPO --comments` and retain the comment author and permalink for any clarification used. The approved requirements snapshot governs scope. Use the requirements update process for scope changes raised in discussion.

Implementers attach observed results for the scenarios agreed during READINESS. Reviewers start with those scenarios and the applicable ADRs. Tie a blocking finding to an acceptance criterion, an ADR, or a reproducible regression. For a rare case, record the conditions needed to reproduce it and the consequence.
