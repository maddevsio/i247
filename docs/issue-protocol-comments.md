# Issue protocol comments

Use the released CLI and an authorized task editor to convert one existing issue with
`i247 task-records --role ROLE --session SESSION --issue N`.
The command writes and verifies the comment checkpoint before replacing the legacy
metadata and generated views with one hidden generation marker. It reads the issue
back to verify which format is authoritative. An interrupted conversion can be
retried with the same arguments.

An issue with the generation marker uses records from the configured publisher’s
comments. Issues still using legacy BODY records remain readable. Preserve the
hidden marker when editing a converted issue in GitHub. After conversion, task
commands leave the description unchanged. Requirements edits can be made in
GitHub or with `task-edit`. If the accepted digest changes, the assigned owner
must run `task-reconcile` before starting or submitting a result. Status and
delivery use the current requirements digest. Existing results and reviews retain
the digest they were recorded against.

`task-records --rollback` restores legacy storage for one issue. It needs the accepted
requirements text to match the current description and the restored body to fit
GitHub’s limit. Rollback seals the comment generation and restores the state
through that seal, including comments accepted while rollback was preparing.
If the BODY update is interrupted, retry rollback. To resume comment writes
while the issue still uses comments, run `task-records` without `--rollback`.
Pending receipts and retained candidate evidence are carried across. Old comment
generations remain in the discussion. If GitHub allocated the issue number before
`task-new` finished, conversion binds the checkpoint to that issue and keeps the
creation receipt pending. Repeating the original `task-new` in either format
finishes the receipt on the same issue or returns the already completed result.

## Record format

The hidden `project-24-7:issue-record:v1` marker wraps UTF-8 JSON encoded as
base64. The issue marker binds the generation, and records name the issue URL.
The reader traverses complete GitHub comment pages in ascending comment ID,
ignores other authors and skips duplicate accepted records. Operation keys and
command receipts remain available in diagnostics. Rendered messages report
assignment, release, reconciliation, submission, review and delivery.
The writer first posts a hidden change and verifies replay accepted it. It then
edits that same comment to display the notice. A rejected record stays hidden.
Retrying an accepted operation can finish a notice whose update was interrupted.

Every record requires `issue` (URL), `generation` (SHA-256 hex digest) and
`kind` (`checkpoint`, `checkpoint-part`, `change` or `storage`). A checkpoint requires the validated
issue state, including assignment, candidate evidence and receipts. Oversized
checkpoints use parts with an integer `index` starting at zero, an integer
`total` from two to four, the SHA-256 `hash` of the serialized checkpoint, and
up to 32,000 ASCII characters of `data` per part. The reader assembles and
validates the full checkpoint before conversion switches the issue anchor. A change
requires `at` (ISO timestamp), `requirements` (accepted SHA-256), `assignment`
(digest of the primary assignment or null) and a nonempty `changes` array.
Each change requires `field` (state field name) and `previous` (expected
SHA-256 or null for absence), with optional `key` (record ID) and `value`
(JSON). Omission of `value` removes the field or keyed entry. The optional
`notice` string holds the text to reveal after readback. State versions
advance on accepted changes. An independent change can be applied after another
change when its requirements, ownership and changed fields still match.
Review assignments for one role must have disjoint active scopes. A storage
record requires `previous` (the last accepted storage comment ID, or zero)
and `sealed` (boolean). Replay accepts ordinary changes while the generation
is open and accepts only the matching storage transition while it is sealed.

The requirements record stores `algorithm` (`sha256`), `hash` (hex) and an
optional `editId`. An edit ID is retained when exactly one GitHub edit matches
the observed description and latest edit time. The digest remains usable if
GitHub provides no matching edit. Comments do not store copies of requirements
text. GitHub may redact edits or expire intermediate history. [Record schema](../src/publication/github-comment-record.ts) · [GitHub edit history](https://docs.github.com/en/communities/moderating-comments-and-conversations/tracking-changes-in-a-comment)

```json
{
  "issue": "https://github.com/example/repo/issues/85",
  "generation": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
  "kind": "change",
  "at": "2026-12-04T15:06:00Z",
  "requirements": "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
  "assignment": null,
  "changes": [{"field": "executionHistory", "previous": null, "value": []}]
}
```
