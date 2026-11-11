# Worker protocol

The configured coordinator creates tasks only through `make task-new`, which enforces
the [task template](../.github/ISSUE_TEMPLATE/task.md). See [creation inputs](interfaces.md#creating-tasks).
Write issues, PRs, review comments, commits and docs in the project's configured
`language` (default `en`), as shown by `briefing`. Chat with the root follows the
conversation's language.

1. Run `make briefing ROLE=implementer PROJECT=sample`, then
   `make task-status PROJECT=sample ISSUE=N FORMAT=json`. Read the issue and current
   assignment. Use the same PROJECT/CONFIG and actual assigned SESSION throughout.
   Missing ownership or required facts go to the coordinator; never guess them.
2. Create a feature branch. Keep one writer per conflicting checkout, file set or
   PR body. Work within the assigned scope; do not revive stopped workers.
3. Record your start and later checkpoints with `task-update` actions `start` and
   `checkpoint`. Name inputs, outputs, resources, due time, wait and next action.
   These are owner reports, not independent acceptance; missing facts stay unknown.
4. Implement, run `make check-fast` locally (typecheck, lint, Vitest changed tests
   against the merge base with `origin/main`; override with `CHECK_FAST_BASE`), push
   and open a PR to main with `Closes #N`. Full `make check` runs in exact-SHA CI;
   run it locally only when explicitly needed. The gate requires 100% statements/branches/functions/lines,
   zero duplicates and zero dead code. No threshold changes or suppressions.
5. Publish your own result for the full pushed SHA and current work cycle:

   ```sh
   make task-update PROJECT=sample ROLE=implementer SESSION=actual-thread-id INPUT=result.json
   make pr-check PROJECT=sample PR=P ISSUE=N SHA=full-head-sha
   ```

   Publication exit 0 confirms readback, even while review or delivery is pending.
   Follow the returned next action; use current version, scope and real evidence links.
   For input fields, use `make command-help COMMAND=task-update ROLE=implementer PROJECT=sample`.
   A publication failure needs an explicit `retry` with the same request ID; inspect
   readback before retrying. Never replace an uncertain operation with a new request.
6. Read CI guidance from `pr-check` or `ci-status`. Reuse exact-SHA green; wait for
   pending CI. If no run exists, an authorized worker runs the suggested dispatch
   once. On failure read the `ci-status` brief, fix, run `check-fast` and push.
   Inspect failures before retrying. Status commands do not start CI.
7. An independent reviewer comments on the PR, starting with
   `Review: APPROVE|CHANGES @ <sha>`. Assigned reviewers and acceptors also record
   their own decisions with `make task-decision PROJECT=sample ROLE=reviewer
   SESSION=actual-thread-id INPUT=decision.json` (use the acceptor role for acceptance).
   `make command-help COMMAND=task-decision PROJECT=sample ROLE=reviewer` gives fields. Comments alone do not satisfy
   the managed decision gate. The author and coordinator cannot supply these verdicts.
8. After independent decisions and CI, run `make task-deliver PROJECT=sample PR=P
   ISSUE=N SHA=full-head-sha`. Resolve blockers with their owners. The authorized
   owner merges with an expected-head guard and no bypass. A changed SHA needs
   current evidence and independent decisions again.
9. Verify merge and issue closure. Close only completed scope; keep partial work
   open with an owner and next action. Report PR URL, head SHA, checks and blockers
   to the coordinator. Publication or closure alone does not prove acceptance.

The coordinator can `release` an active decision assignment using its ID and current
work cycle, with disposition `stopped` or `completed`, reason and reference. This
deactivates only that assignment; primary ownership, binding, result, cycle and
recorded decisions stay unchanged. A fresh assignment of the same role/scope can
then proceed. The operation receipt retains the release details. Wrong cycle,
unknown ID and duplicate release fail; retrying the same request is idempotent.
