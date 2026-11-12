# Worker protocol

The supervisor and configured coordinator create tasks only through `make task-new`, which enforces
the [task template](../.github/ISSUE_TEMPLATE/task.md). See [creation inputs](interfaces.md#creating-tasks).
Write issues, PRs, review comments, commits and docs in the project's configured
`language` (default `en`), as shown by `briefing`. Chat with the supervisor follows the
conversation's language.

1. Run `make briefing ROLE=implementer PROJECT=example`, then
   `make task-status PROJECT=example ISSUE=N FORMAT=json`. Read the issue and current
   assignment. Use the same PROJECT/CONFIG and actual assigned SESSION throughout.
   Missing ownership or required facts go to the coordinator; never guess them.
2. Create a feature branch. Keep one writer per conflicting checkout, file set or
   PR body. Work within the assigned scope; do not revive stopped workers.
3. Use the [meaning-only write commands](task-verbs.md) to record starts, results,
   independent reviews, assignments, releases and guarded delivery. That guide is
   the command reference, including trusted identity, aliases and retry behavior.
   These are owner reports, not independent acceptance; missing facts stay unknown.
4. Implement, run `make check` locally in the project root, push
   and open a PR to main with `Closes #N`. CI runs the same `make check`
   on the exact SHA; report the local result for that SHA. The gate requires 100% statements/branches/functions/lines,
   zero duplicates and zero dead code. No threshold changes or suppressions.
5. Publish your own scoped result for the current PR head using the linked command
   reference. Publication exit 0 confirms readback, even while delivery is pending.
   Repeat the same meaning-only command after an uncertain publication; never
   replace an uncertain operation with a new request.
6. Read CI guidance from `pr-check` or `ci-status`. Reuse exact-SHA green; wait for
   pending CI. If no run exists, an authorized worker runs the suggested dispatch
   once. On failure read the `ci-status` brief, fix, run `make check` and push.
   Inspect failures before retrying. Status commands do not start CI.
7. An independent reviewer publishes their own review and current-cycle decision
   through the linked command reference. Independent product acceptance uses `decide` with configured verdicts and
   guidance; assign acceptors after review passes. The author and coordinator
   cannot supply specialist verdicts.
8. After independent decisions and CI, the authorized coordinator uses guarded
   delivery from the command reference. Resolve blockers with their owners.
   A changed SHA needs current evidence and independent decisions again.
9. Verify merge and issue closure. Close only completed scope; keep partial work
   open with an owner and next action. Report PR URL, head SHA, checks and blockers
   to the coordinator. Publication or closure alone does not prove acceptance.

Release and reassignment rules are documented in the same command reference.

A published independent decision can remain valid after a base-branch merge when
Git reaches the exact approved commit through first-parent base merges only,
proving the task commit IDs are unchanged, and every merge has an empty remerge diff. Status names the original approved
SHA; receipts retain that SHA, cycle, ownership and requirements. Delivery still
requires green CI on the new head. Each configured decision can set
`carryOverOnBaseMerge: false` (default true). Missing local Git objects fail closed;
fetch the PR and base history before observing carry-over. New task commits never
carry decisions. When a merge has a nonempty remerge diff, status provides the exact
`git range-diff` and `git show --remerge-diff` commands naming every non-clean merge for a narrow independent
re-check. Pending or superseded publications never become published decisions.

Harness implementation branches must test write operations against fixture repositories
with `githubReadiness.testFixture: true` (default false). This is trusted configuration
for an isolated test target, never a live repository. Never run branch code against
live issues, even to publish its own progress or result. Use the verified runtime
command shown by briefing; the primary main checkout is also permitted only when
its tracked files are clean and its HEAD equals origin/main.
Pass `CHECKOUT=/absolute/worker-worktree` to checkout-bound verbs when running
trusted code with `make -C <runtime-or-clean-main>`; see the command reference.
Reads remain available from development checkouts. Runtime activation records
the smoke-verified revision;
old installations need an explicit runtime update before publishing.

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
open PRs targeting the delivered base. A bounded GraphQL query observes up to 100
PRs and 10 labels per PR; incomplete connections refuse before label writes.
The query budget is one estimated primary GraphQL point and at most 1100
connection nodes (100 PRs plus 100 × 10 labels), enforced by the delivery budget
test. The [GitHub cost estimate](https://docs.github.com/en/graphql/overview/rate-limits-and-query-limits-for-the-graphql-api#predicting-the-point-value-of-a-query)
counts 1 PR connection plus 100 label connections, divided by 100 and rounded,
with a minimum of 1 point.
One aliased mutation request adds `needs-update` and removes other managed state
labels only where needed, preserving unrelated labels. The new base commit is
absent from other PR heads immediately after delivery, including PRs with unknown
mergeability. Their next own publication recomputes exact readiness. No checks,
decisions, comparisons or PR bodies are observed or published by this refresh.
Partial GraphQL failures require an explicit delivery retry, which reobserves
labels and repairs drift after the durable delivery record.
