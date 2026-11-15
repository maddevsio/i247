# Policy migration inventory

Companion to [the design](policies.md), AC-02 for #610. Baseline: `4d420be00f4d220e8ff21a8afee6364bfe084a87`.
Inventory derived from all `src/bootstrap/*.ts` string/template AST nodes and both
communication JSON catalogs, plus `config/i247.yaml`; source locations below refer
to that baseline. Rows identify source occurrences, not copied canonical prose.
Templates include their computed variants. Short machine tokens, HTML headings,
wire envelopes, aliases and punctuation remain representation details, not new
behavioral policies. No executable checker is added in this docs-only slice.

## Go ownership

The #613 plan (PR #622, head `b7e6cc85a2ca1352232a9b40125fa03c8f1d96ec`)
and the published sub-issues define these owners. Numbers #631, #637 and #639
are concurrent implementation PRs, not Go migration slices.

| Slice | Responsibility |
| --- | --- |
| #627 | Foundation model/ports/command contracts and generated registry wiring |
| #628 | Platform policy resolver/config validation/output contracts |
| #629 | Native metadata facts; no bootstrap prose owned here |
| #630 | Publication persistence and pending-write predicates |
| #632 | CI notices, dispatch/recovery and exact-run facts |
| #633 | Runtime verification, quality and structure guidance |
| #634 | Capacity collection/throttle observations |
| #635 | Local ADR/conflict commands; no bootstrap prose owned here |
| #636 | Task/workflow/decision/checkout/handover rules |
| #638 | PR readiness projections and evidence adapters |
| #640 | Briefing/board/report consumers and context |
| #641 | Delivery authority/merge/cleanup rules |
| #642 | Communication units and channel formatters/transports |
| #643 | Sensor registration/collection/thresholds |
| #644 | Schedule delivery/changed-state/due-time handling |

Domain owner means registration/evaluation ownership, not permission to import
that domain into platform. #628 owns the common definition/resolver contract;
#640 consumes definitions registered by the composition root. Foundation DTOs
cut dependency cycles; #638 projects PR readiness rather than importing task.
Hard check rows expose existing predicates and cannot make them switchable.

## Bootstrap source occurrences

Each row covers the entire literal/template at the given location; the excerpt
is a locator. Shared ids deliberately deduplicate repeated variants. The scan also
includes advisory next-actions and report/refusal prose to avoid losing short
operational hints outside the main guidance module.

| Source | Locator | Unit | Kind | Delivery | Owner |
| --- | --- | --- | --- | --- | --- |
| [advisory.ts:26](../src/bootstrap/advisory.ts#L26) | Ask the owner for a substantive checkpoint'… | checkpoint-overdue | sensor | turn,event | #636 |
| [advisory.ts:28](../src/bootstrap/advisory.ts#L28) | Obtain checkpoint and configured progress limit'… | checkpoint-overdue | sensor | turn,event | #636 |
| [advisory.ts:29](../src/bootstrap/advisory.ts#L29) | Wait for the next checkpoint'… | checkpoint-overdue | sensor | turn,event | #636 |
| [advisory.ts:34](../src/bootstrap/advisory.ts#L34) | Resolve wait: ${execution.wait} … | explicit-wait | sensor | turn,event | #636 |
| [advisory.ts:58](../src/bootstrap/advisory.ts#L58) | Coordinate the named resource with its owner'… | resource-conflict | sensor | turn | #636 |
| [advisory.ts:59](../src/bootstrap/advisory.ts#L59) | Obtain complete resource and active-owner facts'… | resource-conflict | sensor | turn | #636 |
| [advisory.ts:60](../src/bootstrap/advisory.ts#L60) | Resources do not conflict'… | resource-conflict | sensor | turn | #636 |
| [advisory.ts:67](../src/bootstrap/advisory.ts#L67) | Resolve the named dependencies'… | admission | check | turn | #636 |
| [advisory.ts:69](../src/bootstrap/advisory.ts#L69) | Obtain ownership, dependencies and active resources'… | admission | check | turn | #636 |
| [advisory.ts:70](../src/bootstrap/advisory.ts#L70) | Work may be admitted subject to runtime capacity'… | admission | check | turn | #636 |
| [bootstrap-guidance.ts:8](../src/bootstrap/bootstrap-guidance.ts#L8) | Structure limits: complexity 15; function 60 lines; depth 4; module 300 … | structure-limits | rule | briefing,turn | #633 |
| [bootstrap-guidance.ts:13](../src/bootstrap/bootstrap-guidance.ts#L13) | Factory writes require explicit trusted --role ${roleId} and --session <… | trusted-identity | check | briefing,turn | #628 |
| [bootstrap-guidance.ts:13](../src/bootstrap/bootstrap-guidance.ts#L13) | When task-status shows attachments, rerun i247 task-status --issue N --a… | task-attachments | context | briefing,turn | #636 |
| [bootstrap-guidance.ts:13](../src/bootstrap/bootstrap-guidance.ts#L13) | Compatibility publishers pr-status-update, pr-check and task-deliver req… | trusted-identity | check | briefing,turn | #628 |
| [bootstrap-guidance.ts:13](../src/bootstrap/bootstrap-guidance.ts#L13) | Run make quick in the project root locally before pushing; exact-SHA CI … | local-quality | rule | briefing,stage-entry | #633 |
| [bootstrap-guidance.ts:13](../src/bootstrap/bootstrap-guidance.ts#L13) | Run make check in the project root locally before pushing; CI runs the s… | local-quality | rule | briefing,stage-entry | #633 |
| [bootstrap-guidance.ts:14](../src/bootstrap/bootstrap-guidance.ts#L14) | ${resultPublication(context)} Push; dispatch once per ci-status hint whe… | ci-dispatch-before-wait | rule | briefing,turn | #632 |
| [bootstrap-guidance.ts:15](../src/bootstrap/bootstrap-guidance.ts#L15) | Read ci-status brief, fix, run make ${project.ci.localCheck === 'quick' … | ci-failure-recovery | rule | briefing,event | #632 |
| [bootstrap-guidance.ts:17](../src/bootstrap/bootstrap-guidance.ts#L17) | Sinking tasks come with a board hint; follow it once per signal.'… | sinking-triage | rule | briefing,event | #636 |
| [bootstrap-guidance.ts:17](../src/bootstrap/bootstrap-guidance.ts#L17) | Report throttle state changes to the configured supervisor; do not wait … | throttle-change | rule | briefing,event | #634 |
| [bootstrap-guidance.ts:17](../src/bootstrap/bootstrap-guidance.ts#L17) | Act immediately on start and every event/tick while actionable: assign r… | advance-actionable-work | rule | briefing,event | #640 |
| [bootstrap-guidance.ts:20](../src/bootstrap/bootstrap-guidance.ts#L20) | Write issues, PRs, review comments, commits and docs in ${project.langua… | artifact-language | context | briefing | #628 |
| [bootstrap-guidance.ts:28](../src/bootstrap/bootstrap-guidance.ts#L28) | Create tasks only with i247 task-new --role ${roleId} --session <actual-… | task-create-route | rule | briefing,turn | #636 |
| [bootstrap-guidance.ts:29](../src/bootstrap/bootstrap-guidance.ts#L29) | task-edit requires --state auto backlog; omission refuses without change… | task-state-admission | check | briefing,turn | #636 |
| [bootstrap-guidance.ts:30](../src/bootstrap/bootstrap-guidance.ts#L30) | Guidance only. CLI identity is bound by trusted role/session selectors; … | guidance-authority | context | briefing | #628 |
| [bootstrap-guidance.ts:36](../src/bootstrap/bootstrap-guidance.ts#L36) | Follow configured role permissions, GitHub ownership, permitted transiti… | role-authority | check | briefing,turn | #628 |
| [bootstrap-guidance.ts:37](../src/bootstrap/bootstrap-guidance.ts#L37) | The coordinator observes and advances production; specialists perform th… | independent-specialists | rule | briefing,stage-entry | #636 |
| [bootstrap-guidance.ts:38](../src/bootstrap/bootstrap-guidance.ts#L38) | T3 owns execution, routing, schedules and dialogues. Use the supported h… | t3-execution-boundary | context | briefing | #640 |
| [bootstrap-guidance.ts:39](../src/bootstrap/bootstrap-guidance.ts#L39) | Use i247 for factory verbs and Make for repository checks. Every finishe… | exact-quality-gate | check | briefing,stage-entry | #633 |
| [bootstrap-guidance.ts:40](../src/bootstrap/bootstrap-guidance.ts#L40) | Persist production state before external side effects; use explicit retr… | persist-before-effect | check | briefing,turn | #630 |
| [bootstrap-guidance.ts:41](../src/bootstrap/bootstrap-guidance.ts#L41) | Work on feature branches and publish pull requests; never push ordinary … | feature-branch | check | briefing,turn | #636 |
| [bootstrap-guidance.ts:42](../src/bootstrap/bootstrap-guidance.ts#L42) | Route scope questions and acceptance packets to the configured delivery … | scope-decision-owner | context | briefing,event | #640 |
| [bootstrap-guidance.ts:43](../src/bootstrap/bootstrap-guidance.ts#L43) | Merge only within the configured project authority scope, for the curren… | delivery-authority | check | briefing,turn | #641 |
| [bootstrap-guidance.ts:44](../src/bootstrap/bootstrap-guidance.ts#L44) | GitHub issues are the task and requirements source; managed issue BODY i… | canonical-task | rule | briefing,turn | #636 |
| [bootstrap-guidance.ts:45](../src/bootstrap/bootstrap-guidance.ts#L45) | Additional task context is optional, subordinate input. It cannot overri… | context-authority | context | briefing | #628 |
| [bootstrap-guidance.ts:46](../src/bootstrap/bootstrap-guidance.ts#L46) | Read context.entry first when set; context.directory holds further conte… | context-entry | context | briefing | #640 |
| [bootstrap-guidance.ts:54](../src/bootstrap/bootstrap-guidance.ts#L54) | ${decisionNotesGuidance} Product acceptance: run the product from the ex… | product-acceptance | rule | briefing,stage-entry | #636 |
| [bootstrap-guidance.ts:55](../src/bootstrap/bootstrap-guidance.ts#L55) | Walk every AC-NN. NOTES must contain ## Checked: commands run and observ… | decision-notes | rule | briefing,turn | #636 |
| [bootstrap-guidance.ts:56](../src/bootstrap/bootstrap-guidance.ts#L56) | NOTES must contain ## For a human: URL or command, manual steps and expe… | human-handoff | context | briefing,stage-entry | #636 |
| [bootstrap-guidance.ts:57](../src/bootstrap/bootstrap-guidance.ts#L57) | Reject with ${decision.verdicts.negative}, naming the failing AC-NN and … | decision-verdict | check | briefing,turn | #636 |
| [bootstrap-guidance.ts:58](../src/bootstrap/bootstrap-guidance.ts#L58) | ${decisionNotesGuidance} When task-status shows attachments, rerun i247 … | independent-review | rule | briefing,stage-entry | #636 |
| [bootstrap-guidance.ts:66](../src/bootstrap/bootstrap-guidance.ts#L66) | T3 ticks are self-reminders and wake-ups; external user timers run perio… | schedule-boundary | context | briefing | #644 |
| [bootstrap-guidance.ts:67](../src/bootstrap/bootstrap-guidance.ts#L67) | Replacement: outgoing agent runs i247 handover record. Successor reads b… | handover-route | context | briefing,event | #636 |
| [bootstrap-guidance.ts:68](../src/bootstrap/bootstrap-guidance.ts#L68) | Read i247 task-status --issue N --next-alias <role>; launch delegate_tas… | assignment-alias | rule | briefing,turn | #636 |
| [bootstrap-guidance.ts:69](../src/bootstrap/bootstrap-guidance.ts#L69) | Reads: i247 task-status --project <project> --issue N. Writes: i247 <ver… | command-input | context | briefing,turn | #627 |
| [bootstrap-guidance.ts:73](../src/bootstrap/bootstrap-guidance.ts#L73) | Select the next ready task in board priority/dependency/age order, then … | ready-task-order | rule | briefing,turn | #640 |
| [bootstrap-guidance.ts:75](../src/bootstrap/bootstrap-guidance.ts#L75) | After deliver, message every agent of the task: delivered — run task-cle… | delivery-cleanup | rule | briefing,event | #641 |
| [bootstrap-guidance.ts:75](../src/bootstrap/bootstrap-guidance.ts#L75) | After the task is delivered: i247 task-cleanup --role ${roleId} --sessio… | worker-cleanup | context | briefing,event | #636 |
| [bootstrap-guidance.ts:78](../src/bootstrap/bootstrap-guidance.ts#L78) | Review sinking signals and triage notifications on the supervision tick;… | sinking-supervision | rule | briefing,schedule | #636 |
| [bootstrap-guidance.ts:82](../src/bootstrap/bootstrap-guidance.ts#L82) | Read briefing, then i247 handover read, then i247 board; ${supervision.d… | supervisor-start | context | briefing | #640 |
| [bootstrap-guidance.ts:82](../src/bootstrap/bootstrap-guidance.ts#L82) | On start or compaction run i247 handover ${selector} --role ${roleId} --… | coordinator-start | context | briefing | #640 |
| [bootstrap-guidance.ts:82](../src/bootstrap/bootstrap-guidance.ts#L82) | i247 task-status --issue <approved-GitHub-task>; then follow docs/task-v… | worker-start | context | briefing | #636 |
| [bootstrap-guidance.ts:85](../src/bootstrap/bootstrap-guidance.ts#L85) | i247 capacity shows current advisory provider observations'… | capacity-advisory | context | briefing,turn | #634 |
| [bootstrap-guidance.ts:91](../src/bootstrap/bootstrap-guidance.ts#L91) | i247 decide --role ${roleId} --session <bound-session> --issue N --pr N … | decision-command | context | briefing,turn | #636 |
| [bootstrap-guidance.ts:91](../src/bootstrap/bootstrap-guidance.ts#L91) | Follow the executable worker protocol for current assignment, input sche… | worker-evidence-owner | check | briefing,turn | #636 |
| [bootstrap-guidance.ts:97](../src/bootstrap/bootstrap-guidance.ts#L97) | Discuss product/technical questions directly with the human owner; relay… | human-contact | rule | briefing,event | #642 |
| [bootstrap-guidance.ts:98](../src/bootstrap/bootstrap-guidance.ts#L98) | Inform the human owner without waiting for an answer; route questions an… | human-contact | rule | briefing,event | #642 |
| [bootstrap-guidance.ts:99](../src/bootstrap/bootstrap-guidance.ts#L99) | Questions go to your ${config.topology.coordinator} via t3_thread_send (… | question-routing | context | briefing,event | #640 |
| [bootstrap-guidance.ts:101](../src/bootstrap/bootstrap-guidance.ts#L101) | Send blocking questions to the supervisor role via t3_thread_send, threa… | question-routing | context | briefing,event | #640 |
| [bootstrap-guidance.ts:102](../src/bootstrap/bootstrap-guidance.ts#L102) | Supervisor channel is not configured. Obtain projects.<project>.supervis… | question-routing | context | briefing,event | #640 |
| [bootstrap-project.ts:13](../src/bootstrap/bootstrap-project.ts#L13) | Unknown project: ${projectId} … | config-project | check | turn | #628 |
| [communication.ts:13](../src/bootstrap/communication.ts#L13) | Prefix every factory message between agents with your sender tag. Substi… | sender-identity | rule | briefing,event | #642 |
| [communication.ts:21](../src/bootstrap/communication.ts#L21) | ${rule.text} Messages assigning, unblocking or reporting on tasks with c… | steer-only-urgent | rule | briefing,event | #642 |
| [communication.ts:22](../src/bootstrap/communication.ts#L22) | Thread-send recovery hook: require a stable clientRequestId on every ini… | thread-send-recovery | rule | briefing,event | #642 |
| [handover-records.ts:23](../src/bootstrap/handover-records.ts#L23) | Successor: read briefing, then i247 handover read with your own role and… | handover-route | context | turn | #636 |
| [handover.ts:11](../src/bootstrap/handover.ts#L11) | handover requires a configured role and session'… | handover-identity | check | turn | #636 |
| [handover.ts:13](../src/bootstrap/handover.ts#L13) | handover requires project GitHub readiness'… | handover-config | check | turn | #636 |
| [handover.ts:21](../src/bootstrap/handover.ts#L21) | Task inventory: i247 board --project ${projectId}. Use handover read --i… | handover-inventory | context | turn | #636 |
| [handover.ts:26](../src/bootstrap/handover.ts#L26) | #${task.issue} ${task.phase}; summary: ${task.summary}; owner: ${task.ow… | handover-inventory | context | turn | #636 |
| [owner-report.ts:18](../src/bootstrap/owner-report.ts#L18) | owner-report requires --input-file snapshot.json and accepts config, pro… | report-input | check | turn | #640 |
| [owner-report.ts:28](../src/bootstrap/owner-report.ts#L28) | <p>Board tasks not supplied.</p>'… | report-completeness | context | turn | #640 |
| [owner-report.ts:34](../src/bootstrap/owner-report.ts#L34) | <p>Delivery receipts not supplied.</p>'… | report-completeness | context | turn | #640 |
| [owner-report.ts:35](../src/bootstrap/owner-report.ts#L35) | <p>CI observations not supplied.</p>'… | report-completeness | context | turn | #640 |
| [owner-report.ts:37](../src/bootstrap/owner-report.ts#L37) | <h2>Recorded deliveries · ${report.day}</h2>${timeline}<p>Supplied recei… | report-completeness | context | turn | #640 |
| [owner-report.ts:39](../src/bootstrap/owner-report.ts#L39) | <p>Capacity snapshot not supplied.</p>'… | report-completeness | context | turn | #640 |
| [owner-report.ts:40](../src/bootstrap/owner-report.ts#L40) | <p>Finding rows not supplied.</p>'… | report-completeness | context | turn | #640 |
| [session-sender-tag.ts:21](../src/bootstrap/session-sender-tag.ts#L21) | Multiple active assignments for this role/session; reconcile sender iden… | sender-identity | check | turn | #642 |
| [workflow-guidance.ts:8](../src/bootstrap/workflow-guidance.ts#L8) | Assign only when task-status shows no pending publication. '… | pending-publication | check | briefing,turn | #630 |
| [workflow-guidance.ts:11](../src/bootstrap/workflow-guidance.ts#L11) | Configured decisions in prerequisite order: ${decisions.map(([name, poli… | workflow-sequence | context | briefing,stage-entry | #636 |
| [workflow-guidance.ts:13](../src/bootstrap/workflow-guidance.ts#L13) | Workflow starts at ${model.initial}.  … | workflow-sequence | context | briefing,stage-entry | #636 |
| [workflow-guidance.ts:15](../src/bootstrap/workflow-guidance.ts#L15) | . Follow task-status for the current stage and prerequisites; deliver af… | workflow-sequence | context | briefing,stage-entry | #636 |
| [workflow-guidance.ts:25](../src/bootstrap/workflow-guidance.ts#L25) | Publish task-impl for the configured result stage before independent dec… | result-publication | rule | briefing,stage-entry | #636 |
| [workflow-guidance.ts:27](../src/bootstrap/workflow-guidance.ts#L27) | On CI success publish task-impl immediately.'… | result-publication | rule | briefing,stage-entry | #636 |
| [workflow-guidance.ts:36](../src/bootstrap/workflow-guidance.ts#L36) | For a gate-only "${gates}" AC, task-impl --ac-evidence: status in-progre… | ac-evidence | rule | briefing,turn | #636 |

### Structural and short-string coverage

| Source family | Unit / kind / delivery | Owner |
| --- | --- | --- |
| bootstrap.ts startupContext envelope, launch/profile payloads | startup-context / context / briefing; no new rule in serialization | #640 |
| bootstrap-project.ts startupInputs selectors, role/project refusal; startupProject policy/operatingRules/context fields | trusted-invocation / check / turn; startup-context / context / briefing | #628 (config), #640 (consumer), #623 (installed PATH) |
| bootstrap-guidance.ts runtime, commands, queue.command, readinessHandoff start/completion/check/delivery; nested human-contact variants | command-route / context / briefing,turn; keep descriptor-derived verbs | #627 descriptors, #636 task, #638 PR, #641 delivery |
| workflow-guidance.ts stage formatting, terminal/none, gate names and separators | workflow-sequence / context / briefing,stage-entry; derives existing workflow graph | #636 |
| advisory.ts short next strings Obtain owner checkpoint / Obtain next checkpoint; all reason/state tokens | explicit-wait / sensor / turn,event; checkpoint-overdue / sensor / turn,event; tokens stay typed facts | #636 |
| agent-alias.ts all alias templates; sender-tag.ts templates and replacement tokens | assignment-alias / context / turn; sender-identity / context / briefing,event | #636; #642 |
| communication-audiences.json coordination/supervision aliases | communication-audience / context / briefing,event; resolve topology | #642 |
| handover-github.ts record markers, parser errors; handover-records.ts schema; handover.ts envelope labels | handover-record / check / turn; schema/protocol constants retained | #636 |
| owner-report.ts table/tab titles, unknown/no-PR labels and HTML fragments | report-completeness / context / turn; presentation constants remain renderer-owned | #640 |
| session-sender-tag.ts API selectors/schema | sender-identity / check / turn; trusted assignment read stays domain-owned | #642 |

## Communication catalog

Every id in communication-rules.json is listed without duplicating its canonical
text. `all`, coordinator and supervisor applicability is retained via topology.

| Source id | Unit | Kind | Delivery | Owner |
| --- | --- | --- | --- | --- |
| action | communication-action | rule | briefing,event(agent-message) | #642 |
| concise | communication-concise | rule | briefing,event(agent-message) | #642 |
| stop-source | communication-stop-source | rule | briefing,event(agent-message) | #642 |
| queue | steer-only-urgent | rule | briefing,event(agent-message) | #642 |
| verify | communication-verify | rule | briefing,event(agent-message) | #642 |
| evidence | communication-evidence | rule | briefing,event(agent-message) | #642 |
| escalate | communication-escalate | rule | briefing,event(agent-message) | #642 |
| assignment | communication-assignment | rule | briefing,event(agent-message) | #642 |
| relay | communication-relay | rule | briefing,event(agent-message) | #642 |

## Configuration and imported guidance

Current explicit sensor keys are **flow**, **startup-friction** and
**coordinator-turn-rate**. `capacity` is additionally configured by schedule
reference; include it even though there is no `sensors.capacity` override.
Flow (#616) landed as `f5138248180f13b2af0f92fd135fd32d23593cbb`.
Host-load remains a pending addition described below. #571 and #606 were still
unlanded at this baseline; #614 had not started.

| Config path / source | Unit | Kind | Delivery | Owner |
| --- | --- | --- | --- | --- |
| projects.i247.sensors.flow (coordinator audience, waitingMinutes 20; greenWaiting/decidedWaiting/readyWaiting above 0) | flow | sensor | schedule(flow), explicit sense | #643 |
| projects.i247.sensors.startup-friction (command, audience, maxGroupMessages above 30) | startup-friction | sensor | schedule(act-now), explicit sense | #643 |
| projects.i247.sensors.coordinator-turn-rate (audience) | coordinator-turn-rate | sensor | explicit sense; schedule when configured | #643 |
| scheduling.schedules.flow (interval 300s, sensors flow, coordinator audience, threshold) | flow | sensor | schedule(flow) | #643 unit, #644 delivery |
| scheduling.schedules.quotas.sensors capacity, interval 900s, changed, audiences | capacity | sensor | schedule(quotas) | #634 collector, #643 unit, #644 delivery |
| scheduling.schedules.act-now startup-friction, interval 900s, threshold | startup-friction | sensor | schedule(act-now) | #643 unit, #644 delivery |
| operatingRules.head-contains-main text/appliesTo/until/source | head-contains-main | rule | briefing,turn(deliver),handover | #641 |
| workflow.entry.method / startsWith.feature | workflow-entry | context | briefing,start | #636 |
| workflow.stages.implementation entry/output; transition ci when Candidate pushed and local gate passes | stage-implementation | context | briefing,stage-entry(implementation) | #636 |
| workflow.stages.ci entry/output; transitions review Required CI passes, implementation CI fails and code needs correction | stage-ci | context | briefing,stage-entry(ci),event(CI-failed) | #636 graph, #632 CI facts |
| workflow.stages.review entry/output; transitions delivery Review approves, implementation Review requests changes | stage-review | context | briefing,stage-entry(review),event(returned) | #636 |
| workflow.stages.delivery entry/output; transitions done Merge and issue closure verified, ci Current-base CI needs refresh, implementation Candidate needs conflict resolution or correction | stage-delivery | context | briefing,stage-entry(delivery),event(delivered) | #636 graph, #641 facts |
| workflow.stages.done entry/output, terminal | stage-done | context | briefing,stage-entry(done) | #636 |
| githubReadiness.taskDefaults.scopeLabel | issue-scoped-delivery | context | turn(task-status,pr-status) | #636, #638 projection |
| taskDefaults.outcomes.TASK-IMPL meaning/next | outcome-implementation | context | briefing,stage-entry,turn(task-status) | #636 |
| taskDefaults.outcomes.TASK-CHECK meaning/next | outcome-ci | context | briefing,stage-entry,turn(task-status) | #632 facts, #636 outcome |
| taskDefaults.outcomes.TASK-REVIEW meaning/next | outcome-review | context | briefing,stage-entry,turn(task-status) | #636 |
| githubReadiness.decisions.review criterion/marker/verdicts/required/kind/guidance | independent-review | check | stage-entry,turn(review) | #636; #638 readiness projection |
| roles.*.context entries: implementer worker-protocol why; reviewer worker-protocol and task-verbs why; acceptor task-verbs why | role-context | context | briefing | #640 |
| projects.i247.context entry/directory/product/architecture/reference | project-context | context | briefing | #640 |
| deliveryAuthority.scope text/kind/threadId | scope-decision-owner | context | briefing,event | #641 |
| roles.* language/agentLanguage/human/senderTag; senderNames if set | communication-language, human-contact, sender-identity | context | briefing,event | #628 resolution, #642 channel consumption |
| supervision.maxActiveImplementers / featureFreeze | supervision-slots, feature-freeze | rule | briefing,turn(task-new,board) | #640 |
| priorities urgentMessages / rank / blocksOtherDeliveries / ciPrecedence / useCapacityReserve | priority-policy | rule/check projections | turn(task-assign,ci-dispatch,deliver),event | #636, #632, #641, #634 respective predicates |
| capacity.throttle provider/GitHub windows, thresholds, strategies; capacity.github.reserve | capacity-admission | check | turn,event | #634; #628 throttle implementation |
| policy.ciWaitInitialMs / ciWaitMaxMs; ci runners/precedence/localCheck | ci-operation | rule | turn(ci-status,ci-dispatch),stage-entry | #632 |
| sinking ageHours/ownReturns/externalReturns | sinking-triage | sensor | turn(board,task-status),event | #636 |
| verification.quality target/timeoutMs | exact-quality-gate | check | turn(verify),stage-entry | #633 |
| notifications.channels.owner-telegram events/driver/secret-file references | owner-notification | context | schedule,event | #642 |
| scheduling command/senderTag/threads | schedule-routing | context | schedule | #644; sender labels grant no authority |

Configuration workflows stay the source for their texts: project overrides do
not copy stage conditions into a second policy table. `stage-*` context units
adapt the graph to consumers; conditions remain prose. The interim
head-contains-main unit retains its #125 provenance and maps to typed issue-closed
expiry. Observe expiry and the active delivery strategy before rendering it;
do not resurrect an obsolete head-contains-base rule in merge-result mode.

The bootstrap imports below contribute more rule strings. All property paths
(including alternate human-contact branches) are included; values are read from
the owning source rather than copied into this inventory.

| Imported source/property paths | Unit(s) | Kind | Delivery | Owner |
| --- | --- | --- | --- | --- |
| config/coordinator-policy.ts scope; wakeup[0..2]; events[0..6]; handoff; recovery; intervention | coordinator-scope, coordinator-wakeup, coordinator-reconcile, coordinator-handoff, coordinator-recovery, owner-intervention | rule | briefing,event | #640; #636 owns task predicates, #630 publication integrity |
| config/supervisor-guidance.ts identity, duties, limits | supervisor-identity, supervisor-duties, supervisor-limits | rule | briefing | #640 |
| supervisor-guidance.ts startup.start/recovery/tick | supervisor-start | context | briefing,event | #640 |
| supervisor-guidance.ts coldStart.cadence/review/evidence | cold-start-review | rule | briefing,schedule | #640; #643 startup-friction observation |
| supervisor-guidance.ts loadCheck.cadence/coordinator/conflicts/ci/record, including human none record variant | supervision-load | rule | briefing,schedule | #640; #643 observations, #644 delivery |
| supervisor-guidance.ts findings.command/input/rows | finding-lifecycle | rule | briefing,turn(finding) | #636 |
| supervisor-guidance.ts ownerRules, slots, freeze | supervisor-owner-rules, supervision-slots, feature-freeze | rule | briefing,turn | #640; #636 task operations |
| supervisor-guidance.ts control.ticks/tickRecord/stop/resume | supervisor-control | rule | briefing,event | #640; T3 executes controls |
| supervisor-guidance.ts checkout, adr | supervisor-checkout, adr-route | rule/context | briefing,turn | #640; #635 catalog commands |
| resolveSupervisorGuidance duties/questions/contact, maxActiveImplementers and featureFreeze unknown variants | human-contact, supervision-slots, feature-freeze | context | briefing | #640 |
| cli/command-catalog.ts roleCommands, decisionNotesGuidance | command-route, decision-notes | context/rule | briefing,turn | #627 descriptors, #636 decision notes |
| config/operating-rules.ts operatingRules rendering/state/expiry; config/policy.ts nondefault value projection | operating-rule adapters / rule; policy-values / context | rule/context | briefing,handover | #628 definitions, #640 consumer |


### Landed flow sensor (#616)

The current `src/sensors/flow.ts` owns `flowFacts`, `waitingPull`, `flowSensor`
and `flowBrief`: one board projection, no extra CI/runner/task polling. Map all
of these to `flow` / sensor / explicit sense and threshold schedule / #643,
with #640 supplying board facts and #644 owning schedule delivery.

Its current age comparison is strictly greater than `waitingMinutes` (20 in
this factory), using the latest CI/decision timestamp for PRs and task updated
time for ready work. Decision-assigned PRs are excluded. Required passed
readiness rows identify decided PRs waiting for delivery. Ready counts require
a known positive free implementer slot count. Runner slots are configured
capacity less observed running board jobs, not a live runner-health probe.
The canonical brief includes green/decided/ready counts, PR references, idle
runner slots and free implementer slots; missing slot ceilings render unknown.
`at:` remains the unlanded #606 extension, so action-time flow delivery stays
a future obligation rather than a claim about current configuration.

## Concurrent working-rule deltas

These are explicit migration obligations alongside the baseline, not claims that
open PRs have landed. Reconcile the map against main again when each Go owner
ports. #571's reviewed candidate is PR #631 at
`75fdf6c1c1f33012c66a55af2cc35f6c5c32c88e`; its diff was inspected for this map.

| Source/change | Unit | Kind | Delivery | Owner |
| --- | --- | --- | --- | --- |
| #571 bootstrap-project selectors omit primary --config, retain explicit alternate config | trusted-invocation | context | briefing | #628; #623 final installed invocation |
| #571 task-checkout branch-before-start command/refusal | feature-branch | check | turn(task-start) | #636 |
| #571 bootstrap-guidance decision route/marker; targeted tests; reuse exact-SHA CI; decision failure routes to implementation owner | decision-command, independent-review, product-acceptance | rule | briefing,stage-entry | #636 |
| #571 task-checkout detached exact-SHA decision binding/refusal | decision-checkout | check | turn(review,decide) | #636 |
| #571 scheduling/ci pending notice ends turn while waiting | yield-while-waiting | rule | briefing,turn(ci-status),event | #632 CI, #640 briefing |
| #571 decision-notes.ts notes diagnostics; pr-body-input.ts summary/notes limits | publication-limits | check | turn(decide,task-impl) | #636 decisions, #638 PR presentation |
| #571 ci-recovery-guidance.ts conflict path integration → local check → push → dispatch once → green CI → task-impl → narrow re-check | ci-failure-recovery | rule | turn(ci-status),event(returned) | #632 |
| #606 PR #637 host-load builtin, generic sensors.at and verb notices, shared schedule brief | host-load-launch | sensor | turn(task-assign,board),schedule | #643; #644 delivery |
| #614 compact/human channel formatter and timezone/language/format selection | channel-format | context | schedule,event | #642; #628 renderer contract |
| #610 supervisor bundling example | bundle-small-tasks | rule | briefing,turn(task-new,board) | #636 registration; #640 consumer |
| #591 dispatch-before-wait interim instruction | ci-dispatch-before-wait | rule | turn(ci-status) | #632; until observed #591 closed |

## Migration procedure

#628 supplies unit/config/resolver contracts and initial goldens. Each domain
owner moves its source occurrences to registrations, reusing existing predicates,
observations and configured values. Keep the original public behavior through
whole-verb conformance; remove duplicate prose only when the consumer resolves the
registered unit. #640 switches briefing to those assembled descriptors. #643 and
#644 preserve the shared action-time/schedule observation seam; #642 formats the
same facts by channel. #623 embeds the resulting defaults and proves clean binary
execution without checkout assets. Use the #613 acyclic layout and ownership
releases; this map grants no new path ownership or import edge.

For each slice, compare the complete current source strings and sensor keys to
this baseline plus concurrent deltas, account for additions/removals, then add
unit goldens. A changed source line is a reconciliation trigger, not proof a rule
was removed. No domain may leave unexplained prose in the old startup path or
create a second authoritative threshold/decision graph.
