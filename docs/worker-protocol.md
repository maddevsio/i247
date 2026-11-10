# GitHub pilot worker completion

Start with `make context-get ROLE=<your-configured-role> PROJECT=sample` and `make task-status ISSUE=12 FORMAT=json`. Implementers follow the result route below; reviewers and acceptors follow the independent decision route using their own bound role and assignment. Read the issue and its canonical managed metadata for the active assignment, role, session, scope, work cycle, version and dependencies. The bootstrap does not claim work. If the assignment or a required input is absent, report the specific gap to the coordinator; do not guess an ID or resume a stopped owner. Only the assigned writer may change a PR body. One implementation task runs at a time; independent review may run alongside it. A dependency must name its input, output, blocker and owner, or be explicitly none/unknown; the entire parent pilot is not an implicit dependency.

Implement the bounded work on a feature branch, run `make check`, push the candidate and open a PR. Use the actual PR number and full pushed HEAD below. The assigned worker records its own result with a file containing this JSON, populated from current canonical facts (URLs must reference actual evidence):

```json
{"projectId":"sample","issue":12,"expectedVersion":0,"requestId":"unique-stable-request","action":"progress","pr":1,"workCycle":1,"progress":{"sha":"FULL_40_CHARACTER_HEAD_SHA","reason":"actual result","next":"independent review","trigger":"reviewer reply","evidence":["https://github.com/maddevsio/project-24-7/issues/12"],"slices":[],"outcomes":[{"id":"P12-RESULT","verdict":"passed","summary":"actual evidence","evidence":["https://github.com/maddevsio/project-24-7/issues/12"]}]}}
```

Replace every example value with observed facts, including `expectedVersion`, PR, cycle and SHA. `P12-RESULT` is permitted only if it is in the actual assignment scope. Use the configured role and actual bound session, not a guessed identity:

```sh
make task-update ROLE=implementer SESSION='<bound-session>' INPUT=<result.json>
make pr-check PR=<number> SHA=<full-head-sha> CONTRACT=worker-protocol
```

The result command records, publishes and reads back. A missing/stale table blocks completion even when refreshed; retry the same operation with `INPUT` containing `{"projectId":"sample","issue":12,"requestId":"same-request-id","action":"retry"}`. Publication failure retains the result and gives a retry reference. Never create a new request to hide uncertainty. `pr-check` also refreshes and verifies the table; retry it after a stale-table rejection. A published blocked table is not delivery readiness.

Read the returned CI action. Current-SHA green is reused; pending means wait for that run; missing, stale, failed or cancelled means inspect and an authorized worker may explicitly execute the exact suggested command for its assigned candidate. `pr-check` never dispatches or reruns CI. Do not submit duplicate pending runs.

The coordinator assigns independent review (`P12-REVIEW`) and acceptance (`P12-ACCEPTANCE`) scopes; each assigned role records only its own decision using `make task-decision ROLE=<role> SESSION='<bound-session>' INPUT=<decision.json>`. The input is `{"projectId":"sample","issue":12,"expectedVersion":<current-version>,"requestId":"<unique-stable-request>","action":"record","assignmentId":"<actual-decision-assignment-id>","purpose":"review","pr":<number>,"sha":"<full-head-sha>","workCycle":<cycle>,"scope":["<assigned-criterion>"],"verdict":"passed","evidence":["<actual-evidence-url>"],"reason":"<own-finding>"}`. Use `purpose: acceptance` for the independently assigned acceptor. Use `CONTRACT=worker-protocol` with `pr-status`, `pr-status-update`, `pr-check` and `task-deliver` for issue 12; without it PR commands use the parent issue 8 contract. Result and decision commands select the issue 12 contract from their `issue` input. Re-read current facts before each operation. Missing assignment, unsupported action or missing selector is a tool gap for the coordinator to route, not permission to manufacture one.

After independent decisions and CI, run `make task-deliver PR=<number> SHA=<full-head-sha> CONTRACT=worker-protocol`. Its structured blockers identify owner and next action. Delivery requires current published readback and all configured criteria; issue disposition is a separate authorized outcome, not implied by publication or a green check. Report the exact head, gate and evidence, PR link, remaining blockers and near checkpoint to the coordinator. No shell/PR table is an independent verdict.

For root acceptance, freeze the candidate and provide a fresh independent agent only issue 12 and `make context-get ROLE=implementer PROJECT=sample`, plus its actual assigned identity through the normal trusted startup. On an authorized real PR it should record its own result, demonstrate missing/stale rejection, refresh and readback, repeat safely, and report actual outputs for green, pending and no-run CI. Use an existing authorized PR and controlled failure only where the owner can safely restore it. Record a specific blocker if a state or assignment is unavailable; fixture tests are not this acceptance.
