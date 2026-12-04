# GitHub Issue events

The first and only GitHub Issue comment for a confirmed event contains visible
Markdown, a blank line and a final `i247:event` marker. The marker is plain
UTF-8 JSON. It identifies the event and carries the references needed to check
it. Ordinary commands leave the Issue description byte-for-byte unchanged.
Creation, start, progress checkpoints and command bookkeeping add no Issue
comment.

```markdown
[PR #123](https://github.com/example/repo/pull/123) is ready for review at `192391912345`.

<!-- i247:event {"v":1,"event":"ready_for_review","id":"64-character digest of the logical event","data":{"pr":123,"head":"1923919123456789012345678901234567890123"}} -->
```

| Field | Type and use |
| --- | --- |
| `v` | Required integer `1`. Readers reject unknown versions. |
| `event` | Required event type from the table below. |
| `id` | Required opaque string. The same logical event uses the same ID on retry. |
| `data` | Event-specific object. Omitted only for an actionable blocker that needs no additional reference. |

| Event | Data |
| --- | --- |
| `assigned` | Owner alias and accepted requirements revision. |
| `released` | The assignment event ID. |
| `reconciled` | Previous and current requirements revisions. |
| `ready_for_review` | PR number and full head SHA. |
| `changes_requested`, `approved` | PR number, full head SHA and the PR comment or native review ID. |
| `blocked` | When recording a decision, its PR number, full head SHA and comment or review ID. Native dependency relations already explain routine waits. |
| `delivered` | PR number. The visible message links the verified merge and closed Issue. |

A requirements revision has the full `sha256` digest and an optional `editId`.
A decision reference has `commentId` and an optional `editId`, or `reviewId`
for a native review. Revision notes link the source and show the edit time when
GitHub retains it. Reconciliation names the previous and accepted edits using
their individual IDs. If either time is unavailable, the card still shows the
digest for that revision. [GitHub edit history](https://docs.github.com/en/communities/moderating-comments-and-conversations/tracking-changes-in-a-comment)

A changes request or decision blocker links a short verified reason to its PR
decision when available. Longer notes stay in the decision and the card links
directly to the requested changes or blocker.

Only a comment authored by the configured GitHub writer and bearing the same
event ID can confirm a prior attempt. An uncertain response leaves the command
incomplete. Repeating the original command observes the effect and the event
before posting again. Conflicting event data requires inspection.

## Recovery facts

The existing managed installation retains the admitted task version, accepted
requirements digest, role/session/cycle and scope, active execution, exact
candidate and decision bindings, and the expected merge tuple. GitHub supplies
current Issue prose, labels, native dependencies, PR prose and review evidence,
CI, merge and closure. The factory retains a command digest, authenticated
actor and the phase needed to finish publication. A pending result retains its
report until the PR publication is confirmed. A completed review links to the
PR discussion for its full notes.

| Retained facts | Use |
| --- | --- |
| Released assignments | Resolve the actor of older receipts, exclude reused assignment IDs and release a predecessor's checkout after a confirmed successor assignment. |
| Previous requirements revision | Render or retry the reconciliation from the previous digest and edit ID. GitHub supplies any available edit time and current requirements text. |
| Labels-backed task relations | Reconstruct parent and dependency relationships by issue identity. Read open or closed state directly from GitHub. |
| Request receipts | Check the original actor and request digest, recover the affected candidate and resume the pending operation. |
| Current result | Bind ordered evidence and criterion verdicts to the assignment, requirements and exact head. A digest distinguishes real progress from a repeat after published prose is dropped. A distinct criterion summary stays available when the PR has no copy. |

A task creation attempt records its identity before sending the Issue POST.
When a response binds the returned Issue number to that attempt, retry can
complete the same Issue. After an ambiguous response with no proven Issue
number, retry refuses to adopt a title/body match or send another POST.

The previous conversion and rollback command has been removed. Historical
comments remain on their original Issues. Post-switch inspection and any
manual cleanup belong to the supervisor.

## Controlled verification

Each sequence starts with its own installation state and controlled GitHub
responses. The captured first POST bodies are rendered separately with
CommonMark and their final JSON markers are validated against the event schema.

| Command sequence | Checked result |
| --- | --- |
| Start with an existing assignment | Zero Issue comments and unchanged prose. |
| Submit after an authorized requirements edit, then reconcile | The stale submission adds zero cards. Reconciliation adds one card and records the new digest. |
| Submit with lost PR confirmation, then repeat | Zero cards before confirmation. The repeat adds the single exact-head result card. |
| Submit with lost Issue-comment response, then repeat | The repeat finds the same event ID. Exactly one result card remains. |
| Release an existing assignment, then assign with observed edit history | One release and one assignment card. The assignment links the Issue, digest and matching edit time. |
| Repeat an independent approval after a 42.8 KB edit | One approval on the Issue and one full review in the PR. A later reconciliation invalidates the approval for the new digest. |
| Retry delivery with the PR already merged and the Issue already closed | One delivery card. Label repair, branch cleanup and dependent promotion complete without a second merge or closure. |
| Retry a timed-out creation with no proven Issue number | The command refuses an unrelated matching Issue and sends no second create request. |

The sample set exercises all eight notice variants without deploying or writing
to GitHub. It establishes the local CommonMark appearance and the outgoing
JSON. The production switch and supervisor cleanup are separate checks.

## Ownership at the switch

An existing in-progress label can warn of an active assignment whose role,
session and work cycle are absent from the new installation. In this case
task-status reports ownership as unknown, board blocks reassignment, and the
assignment command refuses. Board can still identify a PR that explicitly
links the Issue. The link alone cannot authenticate the worker's submission,
review or delivery authority.

Before reopening general publication, the supervisor records the disposition of
each active pre-switch task and verifies that its previous writer and uncertain
operations have been resolved. When work must continue, the supervisor verifies
the old ownership has ended before the stale in-progress label is cleared.
A new assignment and any required result and independent review use the normal
commands and the current exact revision. Historical evidence remains available
on GitHub.
