# GitHub pilot worker completion

Start with `make context-get ROLE=<your-configured-role> PROJECT=sample` and `make task-status PROJECT=sample ISSUE=<assigned-issue> FORMAT=json`. Use the selected PROJECT and CONFIG consistently in every follow-up command; sample examples use the default configuration, and task-operation projectId must match PROJECT. Implementers follow the result route below; reviewers and acceptors follow the independent decision route using their own bound role and assignment. Read the issue and its canonical managed metadata for the active assignment, role, session, scope, work cycle, version and dependencies. The bootstrap does not claim work. If the assignment or a required input is absent, report the specific gap to the coordinator; do not guess an ID or resume a stopped owner. Only the assigned writer may change a PR body. Independent bounded tasks run in parallel in isolated checkouts. Keep one writer per conflicting checkout, file set or PR body; serialize conflicting integration only. Independent review may run alongside implementation. A dependency must name its input, output, blocker and owner, or be explicitly none/unknown; the entire parent pilot is not an implicit dependency.

When work starts, the assigned worker uses `task-update` action `start` with current `assignmentId`, `workCycle`, `expectedVersion`, a unique `requestId`, and `facts`: named `input`, `output`, `resources` (array), `checkpointDue` (UTC ISO time or null), and explicit `wait` and `next` (text or null). This records server-observed start without requiring a PR or SHA. Later use `checkpoint` with the same fields and `progress`: null unless reporting new substantive progress, otherwise a description. A checkpoint without a prior start leaves start unknown; a later start cannot backdate it. A changed progress description or substantive candidate result records server-observed progress time. Identical reports, waits, refreshes and retries do not advance it. Read `task-status` JSON `execution`; null or null fields mean unknown, including legacy state. Prior rework cycles remain in `executionHistory`. These are owner declarations, not evidence of acceptance. Preserve the request ID on retry.

For an unassigned issue the coordinator uses `make task-update PROJECT=sample ROLE=coordinator SESSION='<coordinator-session>' INPUT=<assignment.json>` with `action: assign`, the current `expectedVersion`, and the actual new actor's `targetId`, `targetOwner`, `targetRole`, `targetSession`, `targetReference` and configured `scope`. This operation snapshots current issue requirements and records ownership/binding together; no retired parent owner is needed to reconcile first. Older requirements remain in history. An active owner blocks another assignment; replacement of inactive ownership starts a later cycle and invalidates earlier progress/decision assignments while retaining historical decisions. Assignment creates no specialist evidence or acceptance.

Implement the bounded work on a feature branch, run `make check`, push the candidate and open a PR. Use the actual PR number and full pushed HEAD below. The assigned worker records its own result with a file containing this JSON, populated from current canonical facts (URLs must reference actual evidence):

```json
{"projectId":"sample","issue":12,"expectedVersion":0,"requestId":"unique-stable-request","action":"progress","pr":1,"workCycle":1,"progress":{"sha":"FULL_40_CHARACTER_HEAD_SHA","reason":"actual result","next":"independent review","trigger":"reviewer reply","evidence":["https://github.com/maddevsio/project-24-7/issues/12"],"slices":[],"outcomes":[{"id":"P12-RESULT","verdict":"passed","summary":"actual evidence","evidence":["https://github.com/maddevsio/project-24-7/issues/12"]}]}}
```

Replace every example value with observed facts, including `expectedVersion`, PR, cycle and SHA. `P12-RESULT` is permitted only if it is in the actual assignment scope. Use the configured role and actual bound session, not a guessed identity:

```sh
make task-update PROJECT=sample ROLE=implementer SESSION='<bound-session>' INPUT=<result.json>
make pr-check PROJECT=sample PR=<number> SHA=<full-head-sha> CONTRACT=worker-protocol
```

The result command records, publishes and reads back. Successful publication returns exit 0 even while independent review or other delivery criteria remain pending. The response names the next action from the final readback; delivery readiness is separate. If publication fails, retry the same operation with `INPUT` containing `{"projectId":"sample","issue":12,"requestId":"same-request-id","action":"retry"}`. Publication failure retains the result and gives a retry reference. Never create a new request to hide uncertainty. `pr-check` also refreshes and verifies the table; retry it after a stale-table rejection. A published blocked table is not delivery readiness.

Read the returned CI action. Current-SHA green is reused; pending means wait for that run; missing, stale, failed or cancelled means inspect and an authorized worker may explicitly execute the exact suggested command for its assigned candidate. `pr-check` never dispatches or reruns CI. Do not submit duplicate pending runs.

The coordinator assigns independent review (`P12-REVIEW`) and acceptance (`P12-ACCEPTANCE`) scopes; each assigned role records only its own decision using `make task-decision PROJECT=sample ROLE=<role> SESSION='<bound-session>' INPUT=<decision.json>`. The input is `{"projectId":"sample","issue":12,"expectedVersion":<current-version>,"requestId":"<unique-stable-request>","action":"record","assignmentId":"<actual-decision-assignment-id>","purpose":"review","pr":<number>,"sha":"<full-head-sha>","workCycle":<cycle>,"scope":["<assigned-criterion>"],"verdict":"passed","evidence":["<actual-evidence-url>"],"reason":"<own-finding>"}`. Use `purpose: acceptance` for the independently assigned acceptor. Use `ISSUE=12` with `pr-status`, `pr-status-update`, `pr-check` and `task-deliver`; `CONTRACT=worker-protocol` remains supported. PR commands require one of these explicit selectors. Supplying both requires a matching issue/contract. Result and decision commands select the issue 12 contract from their `issue` input. Re-read current facts before each operation. Missing assignment, unsupported action or missing selector is a tool gap for the coordinator to route, not permission to manufacture one.

After independent decisions and CI, run `make task-deliver PROJECT=sample PR=<number> SHA=<full-head-sha> CONTRACT=worker-protocol`. Its structured blockers identify owner and next action. Delivery requires current published readback and all configured criteria; issue disposition is a separate authorized outcome, not implied by publication or a green check. Report the exact head, gate and evidence, PR link, remaining blockers and near checkpoint to the coordinator. No shell/PR table is an independent verdict.

For root acceptance, freeze the candidate and provide a fresh independent agent only issue 12 and `make context-get ROLE=implementer PROJECT=sample`, plus its actual assigned identity through the normal trusted startup. On an authorized real PR it should record its own result, demonstrate missing/stale rejection, refresh and readback, repeat safely, and report actual outputs for green, pending and no-run CI. Use an existing authorized PR and controlled failure only where the owner can safely restore it. Record a specific blocker if a state or assignment is unavailable; fixture tests are not this acceptance.

## Ordinary issue selectors and publication

A PR number is never an issue selector. All four PR commands accept the same
explicit `ISSUE=N`; configured issue contracts win, the pilot keeps its own scope,
and other issues use the shared `githubReadiness.taskDefaults` criteria. No new
per-issue YAML is needed. Missing assignment/result/independent decisions remain
unknown. Human Markdown tables do not become evidence. If shared defaults are
absent the command fails closed instead of borrowing the pilot owner or facts.

```sh
make pr-status PROJECT=sample PR=29 ISSUE=25 FORMAT=json
make pr-status-update PROJECT=sample PR=29 ISSUE=25
make pr-check PROJECT=sample PR=29 ISSUE=25
make task-deliver PROJECT=sample PR=29 ISSUE=25 SHA=<exact-full-head-sha>
make pr-status PROJECT=sample PR=32 ISSUE=12 FORMAT=json
make pr-status PROJECT=sample PR=20 ISSUE=18 CONTRACT=ci-cache FORMAT=json
```

Publication can succeed with blocked/unknown criteria; `pr-check` and
`task-deliver` still reject delivery. For intentional prose cleanup, save the
human prose in a file and use `bodyHash` from a fresh JSON status:

```sh
make pr-status-update PROJECT=sample PR=29 ISSUE=25 PROSE_FILE=/tmp/pr29-prose.md EXPECT_BODY_HASH=<bodyHash>
```

The existing publisher validates that hash, preserves the selected prose,
refreshes facts and verifies exact readback. Repeating the identical desired
prose after successful publication is safe. A different concurrent edit fails
closed. No manual GitHub PATCH or model-authored readiness table is needed.

## Retiring an actual primary owner

The configured coordinator may release an actually stopped or completed primary
with a typed `task-update` request, populated from current `task-status` metadata:

```json
{"projectId":"sample","issue":8,"expectedVersion":1,"requestId":"stable-release-operation","action":"release","assignmentId":"actual-current-assignment-id","workCycle":1,"disposition":"stopped","reason":"Observed primary thread stopped","reference":"t3-thread://v2/environment/actual-thread"}
```

Run it through `make task-update PROJECT=sample ROLE=coordinator SESSION=<actual-session>
INPUT=<release.json>`. `completed` is the other disposition; neither means delivery
criteria passed. The reason/reference records the coordinator's observed native
lifecycle fact; the harness does not query T3 or stop the thread. Release preserves
assignment, binding and report history, deactivates primary and decision
assignments, and leaves past decisions historical. It rejects wrong ID, cycle,
version, duplicate release or foreign actor. The same operation/request retry is
idempotent. A later `assign` needs a fresh assignment ID and advances the cycle.
Legacy migration for release reads the actual historical owner/binding and never
impersonates that stopped worker. Native closed issues display as closed; closure
alone never proves criteria passed or authorizes new ownership.

The same coordinator `release` operation also accepts an active decision assignment
ID in the current work cycle. It deactivates only that decision assignment,
preserving the primary assignment, binding, worker result, cycle and recorded
decisions. Disposition, reason and reference remain in the operation receipt.
A new decision assignment of the same role/scope may then use a fresh ID. Wrong
cycle, unknown ID and a second release are rejected; the same request retry is
idempotent.

## Advisory task status

`task-status` includes advisory `overdue`, `wait`, `conflicts` and `admission` observations. Each has `state` (`yes`, `no`, or `unknown`), a stable `reason`, source `references` and suggested `next`. `overdue` yes means the checkpoint due time or configured substantive-progress limit has been reached; no means both are known and within their limits. `wait` yes identifies an owner-declared wait in `detail`; no means the recorded checkpoint has no explicit wait. `conflicts` yes names observed matches with `resource`, `owner` and `reference`; no requires a complete active-owner set with known assignment identities and resources and no match. The candidate assignment is excluded by its canonical assignment ID; missing identities remain unknown. `admission` yes means known ownership, satisfied explicit dependencies and no resource conflict; no means a known blocker or conflict. Unknown inputs remain unknown, while a known conflict or blocked dependency remains decisive even with incomplete observations. Admission is advice, not runtime permission or a capacity claim.

Configure the optional `projects.<id>.githubReadiness.progressLimitMs` for a substantive progress age limit. This is separate from verification command timeout. Missing limits or checkpoint timestamps remain unknown. The evaluator accepts an injected time and explicitly complete or incomplete dependency and active-owner sets. The current task-status projection has no canonical complete source for those sets, so it supplies unknown rather than infer them from labels, running flags or comments. Source discovery is outside this advisory slice.
