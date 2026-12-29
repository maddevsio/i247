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
   open a PR with `Closes #N` and explicitly pass `--base` for the resolved
   [delivery target](configuration.md#delivery-target-branch). Record the local result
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
Notes and Final acceptance. Use `task-status` for current Issue readiness.

The Issue description holds editable requirements. Use `task-status` for
operational facts and the Issue timeline for confirmed outcomes. The
[Issue event contract](issue-protocol-comments.md) describes retained recovery
facts and source links.

Projects may configure `github.readiness.stateLabels` with the six PR states and
label names/colors (see the factory config). Existing PR observations supply label
membership; publishers use resolved current-head outcome rows, including decision
carry-over, and preserve unrelated labels. A label write has no extra observation
or readback. Missing labels are created on first-use validation failure, then the
same write is retried. Other failures propagate through existing publication retry
handling. `pr-status` reports expected/current labels and drift; its suggested
`pr-status-update` command repairs drift through the existing authorized publisher.

Projects may configure `github.readiness.issueStateLabels.in-progress` with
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

For a first run with a new target project, follow the [onboarding task](onboarding.md#6-deliver-and-verify-it).
Role selection is a trusted local operator boundary. Pass your actual assigned
T3 thread ID as `SESSION`.

## Observed CI and approved scope

Read JSON status as the CI result; command exit success alone does not prove CI success. Configured contract selectors
and required checks govern readiness. Supervisor handles current user-approved GitHub
tasks and explicit manual reconciliation within the delegated product scope.
See [coordinator entry](coordinator-entry.md) for routing policy.

## Orca worker placement and handoff

Set `ORCA_CLI` as described in the [Orca setup instructions](../README.md).

In the assigned shell, compare the active assignment from
`i247 task-status --issue "$ISSUE" --format json` with the original dispatch ID,
task ID, surface and work cycle. Read the exact dispatch and worker receipts
with the commands in [Orca placement and messaging](coordinator-entry.md#orca-placement-and-messaging).
Use `"$ORCA_CLI" worktree show --worktree "id:$WORKTREE" --environment local --json`
and compare the repository, checkout, branch and SHA with the recorded launch
handoff and local Git. Confirm the actual native chat ID or terminal context
matches the worker surface. Then record the start from the verified runtime:

```sh
i247 task-start --config "$CONFIG" --role implementer --session "$SESSION" --issue "$ISSUE" --checkout "$PWD"
```

Hand off the start receipt, PR, exact head and local check result via the same
publication route described above. Independent decision workers verify their own
placement and exact detached candidate before publishing a verdict. See the [verified Orca and T3 pilot deliveries](onboarding.md#prepare-a-local-orca-pilot).

## Retire a released checkout without a PR

Closing an issue and releasing its assignment preserve the checkout. If a
managed issue was closed as not planned without a published PR, the released
implementer can explicitly retire the original checkout. Run this command from
the primary checkout with the original session and the absolute bound path.

```sh
i247 task-cleanup --config "$PRIMARY/i247.yaml" --role implementer --session "$SESSION" --issue "$ISSUE" --checkout "$WORKTREE"
```

The command checks the original assignment and checkout binding. It refuses
pending or ambiguous PR publication, open PRs from the branch, a same-name
remote branch, or unavailable evidence. The local tip must be reachable from
the live configured delivery base. Dirty, locked, missing or replaced
worktrees, reused branches and bindings held by another task also refuse.
A published PR follows the existing merged-PR cleanup path.

The command saves the removal plan before changing Git. If the worktree has
already disappeared after a partial removal, retry from the primary checkout
using the same command without `--checkout`. The saved plan pins the refs and
SHA. If Git unregistered the worktree but left files behind, retry from the
primary checkout after restoring directory access. Cleanup checks the original
directory fingerprint and refuses new or modified files. A changed ref or
replacement path also refuses. A completed retry reports
`nothing to remove; finish`.
