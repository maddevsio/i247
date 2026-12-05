# Policy migration inventory

Companion to [the design](policies.md), AC-02 for #610. Baseline: `2f1f309a8680d2dd31bcd4772899096cf6e0f751`.
Inventory derived from all `src/bootstrap/*.ts` string/template AST nodes and both
communication JSON catalogs, plus `i247.yaml`; source locations below refer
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

Freshness columns describe the target unit contract, not a claim that every
required schedule already exists today. Current delivery/config is in the Delivery
column; periodic/both requirements add threshold delivery during the owning Go
slice. Config metadata is start-class; a unit projecting live assignment/candidate
facts is at-delivery even when also described in the startup briefing.

## Bootstrap source occurrences

Each row covers the entire literal/template at the given location; the excerpt
is a locator. Shared ids deliberately deduplicate repeated variants. The scan also
includes advisory next-actions and report/refusal prose to avoid losing short
operational hints outside the main guidance module.

| Source | Locator | Unit | Kind | Delivery | Owner | Freshness: delivery point + reason |
| --- | --- | --- | --- | --- | --- | --- |
| [advisory.ts:26](../src/bootstrap/advisory.ts#L26) | Ask the owner for a substantive checkpoint'… | checkpoint-overdue | sensor | turn,event | #636 | periodic: threshold schedule catches independently changing or aging state |
| [advisory.ts:28](../src/bootstrap/advisory.ts#L28) | Obtain checkpoint and configured progress limit'… | checkpoint-overdue | sensor | turn,event | #636 | periodic: threshold schedule catches independently changing or aging state |
| [advisory.ts:29](../src/bootstrap/advisory.ts#L29) | Wait for the next checkpoint'… | checkpoint-overdue | sensor | turn,event | #636 | periodic: threshold schedule catches independently changing or aging state |
| [advisory.ts:34](../src/bootstrap/advisory.ts#L34) | Resolve wait: ${execution.wait} … | explicit-wait | sensor | turn,event | #636 | at-delivery: verb/stage/event needs current binding, result or prerequisite facts |
| [advisory.ts:58](../src/bootstrap/advisory.ts#L58) | Coordinate the named resource with its owner'… | resource-conflict | sensor | turn | #636 | at-delivery: verb/stage/event needs current binding, result or prerequisite facts |
| [advisory.ts:59](../src/bootstrap/advisory.ts#L59) | Obtain complete resource and active-owner facts'… | resource-conflict | sensor | turn | #636 | at-delivery: verb/stage/event needs current binding, result or prerequisite facts |
| [advisory.ts:60](../src/bootstrap/advisory.ts#L60) | Resources do not conflict'… | resource-conflict | sensor | turn | #636 | at-delivery: verb/stage/event needs current binding, result or prerequisite facts |
| [advisory.ts:67](../src/bootstrap/advisory.ts#L67) | Resolve the named dependencies'… | admission | check | turn | #636 | at-delivery: verb/stage/event needs current binding, result or prerequisite facts |
| [advisory.ts:69](../src/bootstrap/advisory.ts#L69) | Obtain ownership, dependencies and active resources'… | admission | check | turn | #636 | at-delivery: verb/stage/event needs current binding, result or prerequisite facts |
| [advisory.ts:70](../src/bootstrap/advisory.ts#L70) | Work may be admitted subject to runtime capacity'… | admission | check | turn | #636 | at-delivery: verb/stage/event needs current binding, result or prerequisite facts |
| [bootstrap-guidance.ts:8](https://github.com/maddevsio/i247/blob/2f1f309a8680d2dd31bcd4772899096cf6e0f751/src/bootstrap/bootstrap-guidance.ts#L8) | Structure limits: complexity 15; function 60 lines; depth 4; module 300 … | structure-limits | rule | briefing,turn | #633 | start: briefing renders session/config guidance; invalidate after relevant changes |
| [bootstrap-guidance.ts:13](https://github.com/maddevsio/i247/blob/2f1f309a8680d2dd31bcd4772899096cf6e0f751/src/bootstrap/bootstrap-guidance.ts#L13) | Factory writes require explicit trusted --role ${roleId} and --session <… | trusted-identity | check | briefing,turn | #628 | at-delivery: verb/stage/event needs current binding, result or prerequisite facts |
| [bootstrap-guidance.ts:13](https://github.com/maddevsio/i247/blob/2f1f309a8680d2dd31bcd4772899096cf6e0f751/src/bootstrap/bootstrap-guidance.ts#L13) | When task-status shows attachments, rerun i247 task-status --issue N --a… | task-attachments | context | briefing,turn | #636 | start: briefing renders session/config guidance; invalidate after relevant changes |
| [bootstrap-guidance.ts:13](https://github.com/maddevsio/i247/blob/2f1f309a8680d2dd31bcd4772899096cf6e0f751/src/bootstrap/bootstrap-guidance.ts#L13) | Compatibility publishers pr-status-update, pr-check and task-deliver req… | trusted-identity | check | briefing,turn | #628 | at-delivery: verb/stage/event needs current binding, result or prerequisite facts |
| [bootstrap-guidance.ts:15](https://github.com/maddevsio/i247/blob/2f1f309a8680d2dd31bcd4772899096cf6e0f751/src/bootstrap/bootstrap-guidance.ts#L15) | Stalled tasks come with a board hint; follow it once per signal.'… | stalled-triage | rule | briefing,event | #636 | periodic: threshold schedule catches independently changing or aging state |
| [bootstrap-guidance.ts:15](https://github.com/maddevsio/i247/blob/2f1f309a8680d2dd31bcd4772899096cf6e0f751/src/bootstrap/bootstrap-guidance.ts#L15) | Report throttle state changes to the configured supervisor; do not wait … | throttle-change | rule | briefing,event | #634 | both: action/event observations and schedule alerts must share current facts |
| [bootstrap-guidance.ts:15](https://github.com/maddevsio/i247/blob/2f1f309a8680d2dd31bcd4772899096cf6e0f751/src/bootstrap/bootstrap-guidance.ts#L15) | Act immediately on start and every event/tick while actionable: assign r… | advance-actionable-work | rule | briefing,event | #640 | start: briefing renders session/config guidance; invalidate after relevant changes |
| [bootstrap-guidance.ts:18](https://github.com/maddevsio/i247/blob/2f1f309a8680d2dd31bcd4772899096cf6e0f751/src/bootstrap/bootstrap-guidance.ts#L18) | Write issues, PRs, review comments, commits and docs in ${project.langua… | artifact-language | context | briefing | #628 | start: briefing renders session/config guidance; invalidate after relevant changes |
| [bootstrap-guidance.ts:26](https://github.com/maddevsio/i247/blob/2f1f309a8680d2dd31bcd4772899096cf6e0f751/src/bootstrap/bootstrap-guidance.ts#L26) | Create tasks only with i247 task-new --role ${roleId} --session <actual-… | task-create-route | rule | briefing,turn | #636 | start: briefing renders session/config guidance; invalidate after relevant changes |
| [bootstrap-guidance.ts:27](https://github.com/maddevsio/i247/blob/2f1f309a8680d2dd31bcd4772899096cf6e0f751/src/bootstrap/bootstrap-guidance.ts#L27) | task-edit requires --state auto backlog; omission refuses without change… | task-state-admission | check | briefing,turn | #636 | at-delivery: verb/stage/event needs current binding, result or prerequisite facts |
| [bootstrap-guidance.ts:28](https://github.com/maddevsio/i247/blob/2f1f309a8680d2dd31bcd4772899096cf6e0f751/src/bootstrap/bootstrap-guidance.ts#L28) | Guidance only. CLI identity is bound by trusted role/session selectors; … | guidance-authority | context | briefing | #628 | start: briefing renders session/config guidance; invalidate after relevant changes |
| [bootstrap-guidance.ts:34](https://github.com/maddevsio/i247/blob/2f1f309a8680d2dd31bcd4772899096cf6e0f751/src/bootstrap/bootstrap-guidance.ts#L34) | Follow configured role permissions, GitHub ownership, permitted transiti… | role-authority | check | briefing,turn | #628 | at-delivery: verb/stage/event needs current binding, result or prerequisite facts |
| [bootstrap-guidance.ts:35](https://github.com/maddevsio/i247/blob/2f1f309a8680d2dd31bcd4772899096cf6e0f751/src/bootstrap/bootstrap-guidance.ts#L35) | The coordinator observes and advances production; specialists perform th… | independent-specialists | rule | briefing,stage-entry | #636 | start: briefing renders session/config guidance; invalidate after relevant changes |
| [bootstrap-guidance.ts:36](https://github.com/maddevsio/i247/blob/2f1f309a8680d2dd31bcd4772899096cf6e0f751/src/bootstrap/bootstrap-guidance.ts#L36) | T3 owns execution, routing, schedules and dialogues. Use the supported h… | t3-execution-boundary | context | briefing | #640 | start: briefing renders session/config guidance; invalidate after relevant changes |
| [bootstrap-guidance.ts:37](https://github.com/maddevsio/i247/blob/2f1f309a8680d2dd31bcd4772899096cf6e0f751/src/bootstrap/bootstrap-guidance.ts#L37) | Use i247 for factory verbs and Make for repository checks. Every finishe… | exact-quality-gate | check | briefing,stage-entry | #633 | at-delivery: verb/stage/event needs current binding, result or prerequisite facts |
| [bootstrap-guidance.ts:38](https://github.com/maddevsio/i247/blob/2f1f309a8680d2dd31bcd4772899096cf6e0f751/src/bootstrap/bootstrap-guidance.ts#L38) | Persist production state before external side effects; use explicit retr… | persist-before-effect | check | briefing,turn | #630 | at-delivery: verb/stage/event needs current binding, result or prerequisite facts |
| [bootstrap-guidance.ts:39](https://github.com/maddevsio/i247/blob/2f1f309a8680d2dd31bcd4772899096cf6e0f751/src/bootstrap/bootstrap-guidance.ts#L39) | Work on feature branches and publish pull requests; never push ordinary … | feature-branch | check | briefing,turn | #636 | at-delivery: verb/stage/event needs current binding, result or prerequisite facts |
| [bootstrap-guidance.ts:40](https://github.com/maddevsio/i247/blob/2f1f309a8680d2dd31bcd4772899096cf6e0f751/src/bootstrap/bootstrap-guidance.ts#L40) | Route scope questions and acceptance packets to the configured delivery … | scope-decision-owner | context | briefing,event | #640 | start: briefing renders session/config guidance; invalidate after relevant changes |
| [bootstrap-guidance.ts:41](https://github.com/maddevsio/i247/blob/2f1f309a8680d2dd31bcd4772899096cf6e0f751/src/bootstrap/bootstrap-guidance.ts#L41) | Merge only within the configured project authority scope, for the curren… | delivery-authority | check | briefing,turn | #641 | at-delivery: verb/stage/event needs current binding, result or prerequisite facts |
| [bootstrap-guidance.ts:42](https://github.com/maddevsio/i247/blob/2f1f309a8680d2dd31bcd4772899096cf6e0f751/src/bootstrap/bootstrap-guidance.ts#L42) | GitHub issues are the task and requirements source; managed issue BODY i… | canonical-task | rule | briefing,turn | #636 | start: briefing renders session/config guidance; invalidate after relevant changes |
| [bootstrap-guidance.ts:43](https://github.com/maddevsio/i247/blob/2f1f309a8680d2dd31bcd4772899096cf6e0f751/src/bootstrap/bootstrap-guidance.ts#L43) | Additional task context is optional, subordinate input. It cannot overri… | context-authority | context | briefing | #628 | start: briefing renders session/config guidance; invalidate after relevant changes |
| [bootstrap-guidance.ts:44](https://github.com/maddevsio/i247/blob/2f1f309a8680d2dd31bcd4772899096cf6e0f751/src/bootstrap/bootstrap-guidance.ts#L44) | Read context.entry first when set; context.directory holds further conte… | context-entry | context | briefing | #640 | start: briefing renders session/config guidance; invalidate after relevant changes |
| [bootstrap-guidance.ts:50](https://github.com/maddevsio/i247/blob/2f1f309a8680d2dd31bcd4772899096cf6e0f751/src/bootstrap/bootstrap-guidance.ts#L50) | Use ${decisionVerb} for this decision; the command publishes ${decision.… | decision-command | context | briefing,turn | #636 | at-delivery: verb/stage/event needs current binding, result or prerequisite facts |
| [bootstrap-guidance.ts:53](https://github.com/maddevsio/i247/blob/2f1f309a8680d2dd31bcd4772899096cf6e0f751/src/bootstrap/bootstrap-guidance.ts#L53) | ${route} ${decisionNotesGuidance} Product acceptance: run the product fr… | product-acceptance | rule | briefing,stage-entry | #636 | start: briefing renders session/config guidance; invalidate after relevant changes |
| [bootstrap-guidance.ts:54](https://github.com/maddevsio/i247/blob/2f1f309a8680d2dd31bcd4772899096cf6e0f751/src/bootstrap/bootstrap-guidance.ts#L54) | Walk every AC-NN. NOTES must contain ## Checked: commands run and observ… | decision-notes | rule | briefing,turn | #636 | start: briefing renders session/config guidance; invalidate after relevant changes |
| [bootstrap-guidance.ts:55](https://github.com/maddevsio/i247/blob/2f1f309a8680d2dd31bcd4772899096cf6e0f751/src/bootstrap/bootstrap-guidance.ts#L55) | NOTES must contain ## For a human: URL or command, manual steps and expe… | human-handoff | context | briefing,stage-entry | #636 | start: briefing renders session/config guidance; invalidate after relevant changes |
| [bootstrap-guidance.ts:56](https://github.com/maddevsio/i247/blob/2f1f309a8680d2dd31bcd4772899096cf6e0f751/src/bootstrap/bootstrap-guidance.ts#L56) | Reject with ${decision.verdicts.negative}, naming the failing AC-NN and … | decision-verdict | check | briefing,turn | #636 | at-delivery: verb/stage/event needs current binding, result or prerequisite facts |
| [bootstrap-guidance.ts:57](https://github.com/maddevsio/i247/blob/2f1f309a8680d2dd31bcd4772899096cf6e0f751/src/bootstrap/bootstrap-guidance.ts#L57) | ${route} ${decisionNotesGuidance} When task-status shows attachments, re… | independent-review | rule | briefing,stage-entry | #636 | start: briefing renders session/config guidance; invalidate after relevant changes |
| [bootstrap-guidance.ts:65](https://github.com/maddevsio/i247/blob/2f1f309a8680d2dd31bcd4772899096cf6e0f751/src/bootstrap/bootstrap-guidance.ts#L65) | T3 ticks are self-reminders and wake-ups; external user timers run perio… | schedule-boundary | context | briefing | #644 | start: briefing renders session/config guidance; invalidate after relevant changes |
| [bootstrap-guidance.ts:66](https://github.com/maddevsio/i247/blob/2f1f309a8680d2dd31bcd4772899096cf6e0f751/src/bootstrap/bootstrap-guidance.ts#L66) | Replacement: outgoing agent runs i247 handover record. Successor reads b… | handover-route | context | briefing,event | #636 | start: briefing renders session/config guidance; invalidate after relevant changes |
| [bootstrap-guidance.ts:67](https://github.com/maddevsio/i247/blob/2f1f309a8680d2dd31bcd4772899096cf6e0f751/src/bootstrap/bootstrap-guidance.ts#L67) | Read i247 task-status --issue N --next-alias <role>; launch delegate_tas… | assignment-alias | rule | briefing,turn | #636 | start: briefing renders session/config guidance; invalidate after relevant changes |
| [bootstrap-guidance.ts:68](https://github.com/maddevsio/i247/blob/2f1f309a8680d2dd31bcd4772899096cf6e0f751/src/bootstrap/bootstrap-guidance.ts#L68) | Reads: i247 task-status --issue N. Writes: i247 <ver… | command-input | context | briefing,turn | #627 | start: briefing renders session/config guidance; invalidate after relevant changes |
| [bootstrap-guidance.ts:72](https://github.com/maddevsio/i247/blob/2f1f309a8680d2dd31bcd4772899096cf6e0f751/src/bootstrap/bootstrap-guidance.ts#L72) | Select the next ready task in board priority/dependency/age order, then … | ready-task-order | rule | briefing,turn | #640 | at-delivery: verb/stage/event needs current binding, result or prerequisite facts |
| [bootstrap-guidance.ts:74](https://github.com/maddevsio/i247/blob/2f1f309a8680d2dd31bcd4772899096cf6e0f751/src/bootstrap/bootstrap-guidance.ts#L74) | After deliver, message every agent of the task: delivered — run task-cle… | delivery-cleanup | rule | briefing,event | #641 | at-delivery: verb/stage/event needs current binding, result or prerequisite facts |
| [bootstrap-guidance.ts:74](https://github.com/maddevsio/i247/blob/2f1f309a8680d2dd31bcd4772899096cf6e0f751/src/bootstrap/bootstrap-guidance.ts#L74) | After the task is delivered: i247 task-cleanup --role ${roleId} --sessio… | worker-cleanup | context | briefing,event | #636 | at-delivery: verb/stage/event needs current binding, result or prerequisite facts |
| [bootstrap-guidance.ts:77](https://github.com/maddevsio/i247/blob/2f1f309a8680d2dd31bcd4772899096cf6e0f751/src/bootstrap/bootstrap-guidance.ts#L77) | Review stalled signals and triage notifications on the supervision tick;… | stalled-supervision | rule | briefing,schedule | #636 | periodic: threshold schedule catches independently changing or aging state |
| [bootstrap-guidance.ts:81](https://github.com/maddevsio/i247/blob/2f1f309a8680d2dd31bcd4772899096cf6e0f751/src/bootstrap/bootstrap-guidance.ts#L81) | Read briefing, then i247 handover read, then i247 board; ${supervision.d… | supervisor-start | context | briefing | #640 | start: briefing renders session/config guidance; invalidate after relevant changes |
| [bootstrap-guidance.ts:81](https://github.com/maddevsio/i247/blob/2f1f309a8680d2dd31bcd4772899096cf6e0f751/src/bootstrap/bootstrap-guidance.ts#L81) | On start or compaction run i247 handover ${selector} --role ${roleId} --… | coordinator-start | context | briefing | #640 | start: briefing renders session/config guidance; invalidate after relevant changes |
| [bootstrap-guidance.ts:81](https://github.com/maddevsio/i247/blob/2f1f309a8680d2dd31bcd4772899096cf6e0f751/src/bootstrap/bootstrap-guidance.ts#L81) | i247 task-status --issue <approved-GitHub-task>; then follow docs/task-v… | worker-start | context | briefing | #636 | start: briefing renders session/config guidance; invalidate after relevant changes |
| [bootstrap-guidance.ts:84](https://github.com/maddevsio/i247/blob/2f1f309a8680d2dd31bcd4772899096cf6e0f751/src/bootstrap/bootstrap-guidance.ts#L84) | i247 capacity shows current advisory provider observations'… | capacity-advisory | context | briefing,turn | #634 | both: action/event observations and schedule alerts must share current facts |
| [bootstrap-guidance.ts:90](https://github.com/maddevsio/i247/blob/2f1f309a8680d2dd31bcd4772899096cf6e0f751/src/bootstrap/bootstrap-guidance.ts#L90) | i247 ${decisionVerb} --role ${roleId} --session <bound-session> --issue … | decision-command | context | briefing,turn | #636 | at-delivery: verb/stage/event needs current binding, result or prerequisite facts |
| [bootstrap-guidance.ts:90](https://github.com/maddevsio/i247/blob/2f1f309a8680d2dd31bcd4772899096cf6e0f751/src/bootstrap/bootstrap-guidance.ts#L90) | Follow the executable worker protocol for current assignment, input sche… | worker-evidence-owner | check | briefing,turn | #636 | at-delivery: verb/stage/event needs current binding, result or prerequisite facts |
| [bootstrap-guidance.ts:96](https://github.com/maddevsio/i247/blob/2f1f309a8680d2dd31bcd4772899096cf6e0f751/src/bootstrap/bootstrap-guidance.ts#L96) | Discuss product/technical questions directly with the human owner; relay… | human-contact | rule | briefing,event | #642 | start: briefing renders session/config guidance; invalidate after relevant changes |
| [bootstrap-guidance.ts:97](https://github.com/maddevsio/i247/blob/2f1f309a8680d2dd31bcd4772899096cf6e0f751/src/bootstrap/bootstrap-guidance.ts#L97) | Inform the human owner without waiting for an answer; route questions an… | human-contact | rule | briefing,event | #642 | start: briefing renders session/config guidance; invalidate after relevant changes |
| [bootstrap-guidance.ts:98](https://github.com/maddevsio/i247/blob/2f1f309a8680d2dd31bcd4772899096cf6e0f751/src/bootstrap/bootstrap-guidance.ts#L98) | Questions go to your ${config.topology.coordinator} via t3_thread_send (… | question-routing | context | briefing,event | #640 | at-delivery: verb/stage/event needs current binding, result or prerequisite facts |
| [bootstrap-guidance.ts:100](https://github.com/maddevsio/i247/blob/2f1f309a8680d2dd31bcd4772899096cf6e0f751/src/bootstrap/bootstrap-guidance.ts#L100) | Send blocking questions to the supervisor role via t3_thread_send, threa… | question-routing | context | briefing,event | #640 | at-delivery: verb/stage/event needs current binding, result or prerequisite facts |
| [bootstrap-guidance.ts:101](https://github.com/maddevsio/i247/blob/2f1f309a8680d2dd31bcd4772899096cf6e0f751/src/bootstrap/bootstrap-guidance.ts#L101) | Supervisor channel is not configured. Obtain projects.<project>.supervis… | question-routing | context | briefing,event | #640 | at-delivery: verb/stage/event needs current binding, result or prerequisite facts |
| [bootstrap-guidance.ts:106](https://github.com/maddevsio/i247/blob/2f1f309a8680d2dd31bcd4772899096cf6e0f751/src/bootstrap/bootstrap-guidance.ts#L106) | Run targeted tests only; reuse the exact-SHA CI make check result.'… | independent-review | rule | briefing,stage-entry | #636 | start: briefing renders session/config guidance; invalidate after relevant changes |
| [bootstrap-guidance.ts:106](https://github.com/maddevsio/i247/blob/2f1f309a8680d2dd31bcd4772899096cf6e0f751/src/bootstrap/bootstrap-guidance.ts#L106) | Run make quick in the project root locally before pushing; exact-SHA CI … | local-quality | rule | briefing,stage-entry | #633 | start: briefing renders session/config guidance; invalidate after relevant changes |
| [bootstrap-guidance.ts:106](https://github.com/maddevsio/i247/blob/2f1f309a8680d2dd31bcd4772899096cf6e0f751/src/bootstrap/bootstrap-guidance.ts#L106) | Run make check in the project root locally before pushing; CI runs the s… | local-quality | rule | briefing,stage-entry | #633 | start: briefing renders session/config guidance; invalidate after relevant changes |
| [bootstrap-guidance.ts:107](https://github.com/maddevsio/i247/blob/2f1f309a8680d2dd31bcd4772899096cf6e0f751/src/bootstrap/bootstrap-guidance.ts#L107) | Reuse exact-SHA CI at its configured stage; follow task-status prerequis… | independent-review | rule | briefing,stage-entry | #636 | start: briefing renders session/config guidance; invalidate after relevant changes |
| [bootstrap-guidance.ts:107](https://github.com/maddevsio/i247/blob/2f1f309a8680d2dd31bcd4772899096cf6e0f751/src/bootstrap/bootstrap-guidance.ts#L107) | ${resultPublication(context)} Push; dispatch once per ci-status hint whe… | ci-dispatch-before-wait | rule | briefing,turn | #632 | at-delivery: verb/stage/event needs current binding, result or prerequisite facts |
| [bootstrap-guidance.ts:108](https://github.com/maddevsio/i247/blob/2f1f309a8680d2dd31bcd4772899096cf6e0f751/src/bootstrap/bootstrap-guidance.ts#L108) | Report failing CI to the assigned implementation owner; resume the decis… | ci-failure-recovery | rule | briefing,event | #632 | at-delivery: verb/stage/event needs current binding, result or prerequisite facts |
| [bootstrap-guidance.ts:108](https://github.com/maddevsio/i247/blob/2f1f309a8680d2dd31bcd4772899096cf6e0f751/src/bootstrap/bootstrap-guidance.ts#L108) | Read ci-status brief, fix, run make ${project.ci.localCheck === 'quick' … | ci-failure-recovery | rule | briefing,event | #632 | at-delivery: verb/stage/event needs current binding, result or prerequisite facts |
| [bootstrap-project.ts:13](https://github.com/maddevsio/i247/blob/2f1f309a8680d2dd31bcd4772899096cf6e0f751/src/bootstrap/bootstrap-project.ts#L13) | Unknown project: ${projectId} … | config-project | check | turn | #628 | at-delivery: verb/stage/event needs current binding, result or prerequisite facts |
| [communication.ts:13](../src/bootstrap/communication.ts#L13) | Prefix every factory message between agents with your sender tag. Substi… | sender-identity | rule | briefing,event | #642 | at-delivery: resolve canonical current cycle/replacement alias and configured template |
| [communication.ts:21](../src/bootstrap/communication.ts#L21) | ${rule.text} Messages assigning, unblocking or reporting on tasks with c… | steer-only-urgent | rule | briefing,event | #642 | start: briefing renders session/config guidance; invalidate after relevant changes |
| [communication.ts:22](../src/bootstrap/communication.ts#L22) | Thread-send recovery hook: require a stable clientRequestId on every ini… | thread-send-recovery | rule | briefing,event | #642 | start: briefing renders session/config guidance; invalidate after relevant changes |
| [handover-records.ts:23](../src/bootstrap/handover-records.ts#L23) | Successor: read briefing, then i247 handover read with your own role and… | handover-route | context | turn | #636 | start: briefing renders session/config guidance; invalidate after relevant changes |
| [handover.ts:11](../src/bootstrap/handover.ts#L11) | handover requires a configured role and session'… | handover-identity | check | turn | #636 | at-delivery: verb/stage/event needs current binding, result or prerequisite facts |
| [handover.ts:13](../src/bootstrap/handover.ts#L13) | handover requires project GitHub readiness'… | handover-config | check | turn | #636 | at-delivery: verb/stage/event needs current binding, result or prerequisite facts |
| [handover.ts:21](../src/bootstrap/handover.ts#L21) | Task inventory: i247 board. Use handover read --i… | handover-inventory | context | turn | #636 | at-delivery: verb/stage/event needs current binding, result or prerequisite facts |
| [handover.ts:26](../src/bootstrap/handover.ts#L26) | #${task.issue} ${task.phase}; summary: ${task.summary}; owner: ${task.ow… | handover-inventory | context | turn | #636 | at-delivery: verb/stage/event needs current binding, result or prerequisite facts |
| [session-alias.ts:21](../src/bootstrap/session-alias.ts#L21) | Multiple active assignments for this role/session; reconcile sender iden… | sender-identity | check | turn | #642 | at-delivery: verb/stage/event needs current binding, result or prerequisite facts |
| [workflow-guidance.ts:8](../src/bootstrap/workflow-guidance.ts#L8) | Assign only when task-status shows no pending publication. '… | pending-publication | check | briefing,turn | #630 | at-delivery: verb/stage/event needs current binding, result or prerequisite facts |
| [workflow-guidance.ts:11](../src/bootstrap/workflow-guidance.ts#L11) | Configured decisions in prerequisite order: ${decisions.map(([name, poli… | workflow-sequence | context | briefing,stage-entry | #636 | start: briefing renders session/config guidance; invalidate after relevant changes |
| [workflow-guidance.ts:13](../src/bootstrap/workflow-guidance.ts#L13) | Workflow starts at ${model.initial}.  … | workflow-sequence | context | briefing,stage-entry | #636 | start: briefing renders session/config guidance; invalidate after relevant changes |
| [workflow-guidance.ts:15](../src/bootstrap/workflow-guidance.ts#L15) | . Follow task-status for the current stage and prerequisites; deliver af… | workflow-sequence | context | briefing,stage-entry | #636 | start: briefing renders session/config guidance; invalidate after relevant changes |
| [workflow-guidance.ts:25](../src/bootstrap/workflow-guidance.ts#L25) | Publish task-impl for the configured result stage before independent dec… | result-publication | rule | briefing,stage-entry | #636 | at-delivery: verb/stage/event needs current binding, result or prerequisite facts |
| [workflow-guidance.ts:27](../src/bootstrap/workflow-guidance.ts#L27) | On CI success publish task-impl immediately.'… | result-publication | rule | briefing,stage-entry | #636 | at-delivery: verb/stage/event needs current binding, result or prerequisite facts |
| [workflow-guidance.ts:36](../src/bootstrap/workflow-guidance.ts#L36) | For a gate-only "${gates}" AC, task-impl --ac-evidence: status in-progre… | ac-evidence | rule | briefing,turn | #636 | at-delivery: verb/stage/event needs current binding, result or prerequisite facts |

### Structural and short-string coverage

| Source family | Unit / kind / delivery | Owner | Freshness: delivery point + reason |
| --- | --- | --- | --- |
| bootstrap.ts startupContext envelope, launch/profile payloads | startup-context / context / briefing; no new rule in serialization | #640 | start: briefing renders session/config guidance; invalidate after relevant changes |
| bootstrap-project.ts startupInputs selectors, role/project refusal; startupProject policy/operatingRules/context fields | trusted-invocation / check / turn; startup-context / context / briefing | #628 (config), #640 (consumer), #623 (installed PATH) | at-delivery: verb/stage/event needs current binding, result or prerequisite facts |
| bootstrap-guidance.ts runtime, commands, queue.command, readinessHandoff start/completion/check/delivery; nested human-contact variants | command-route / context / briefing,turn; keep descriptor-derived verbs | #627 descriptors, #636 task, #638 PR, #641 delivery | at-delivery: verb/stage/event needs current binding, result or prerequisite facts |
| workflow-guidance.ts stage formatting, terminal/none, gate names and separators | workflow-sequence / context / briefing,stage-entry; derives existing workflow graph | #636 | start: briefing renders session/config guidance; invalidate after relevant changes |
| advisory.ts short next strings Obtain owner checkpoint / Obtain next checkpoint; all reason/state tokens | explicit-wait / sensor / turn,event; checkpoint-overdue / sensor / turn,event; tokens stay typed facts | #636 | periodic: threshold schedule catches independently changing or aging state |
| agent-alias.ts all alias templates; message-alias.ts templates and replacement tokens | assignment-alias / context / turn; sender-identity / context / briefing,event | #636; #642 | start: briefing renders session/config guidance; invalidate after relevant changes |
| communication-audiences.json coordination/supervision aliases | communication-audience / context / briefing,event; resolve topology | #642 | start: briefing renders session/config guidance; invalidate after relevant changes |
| handover-github.ts record markers, parser errors; handover-records.ts schema; handover.ts envelope labels | handover-record / check / turn; schema/protocol constants retained | #636 | at-delivery: verb/stage/event needs current binding, result or prerequisite facts |
| session-alias.ts API selectors/schema | sender-identity / check / turn; trusted assignment read stays domain-owned | #642 | at-delivery: verb/stage/event needs current binding, result or prerequisite facts |

## Communication catalog

Every id in communication-rules.json is listed without duplicating its canonical
text. `all`, coordinator and supervisor applicability is retained via topology.

| Source id | Unit | Kind | Delivery | Owner | Freshness: delivery point + reason |
| --- | --- | --- | --- | --- | --- |
| action | communication-action | rule | briefing,event(agent-message) | #642 | start: briefing renders session/config guidance; invalidate after relevant changes |
| concise | communication-concise | rule | briefing,event(agent-message) | #642 | start: briefing renders session/config guidance; invalidate after relevant changes |
| stop-source | communication-stop-source | rule | briefing,event(agent-message) | #642 | start: briefing renders session/config guidance; invalidate after relevant changes |
| queue | steer-only-urgent | rule | briefing,event(agent-message) | #642 | start: briefing renders session/config guidance; invalidate after relevant changes |
| verify | communication-verify | rule | briefing,event(agent-message) | #642 | start: briefing renders session/config guidance; invalidate after relevant changes |
| evidence | communication-evidence | rule | briefing,event(agent-message) | #642 | start: briefing renders session/config guidance; invalidate after relevant changes |
| escalate | communication-escalate | rule | briefing,event(agent-message) | #642 | start: briefing renders session/config guidance; invalidate after relevant changes |
| assignment | communication-assignment | rule | briefing,event(agent-message) | #642 | start: briefing renders session/config guidance; invalidate after relevant changes |
| relay | communication-relay | rule | briefing,event(agent-message) | #642 | start: briefing renders session/config guidance; invalidate after relevant changes |

## Configuration and imported guidance

Current explicit sensor keys are **flow**, **startup-friction** and
**coordinator-turn-rate**. `capacity` is additionally configured by schedule
reference; include it even though there is no `sensors.capacity` override.
Flow (#616) landed as `f5138248180f13b2af0f92fd135fd32d23593cbb`.
Host-load remains a pending addition described below. #571 landed as
`176276b1`; its bootstrap literals above and tool changes below are current.
#606 remained unlanded at this baseline; #614 had not started.

| Config path / source | Unit | Kind | Delivery | Owner | Freshness: delivery point + reason |
| --- | --- | --- | --- | --- | --- |
| projects.i247.sensors.flow (coordinator audience, waitingMinutes 20; greenWaiting/decidedWaiting/readyWaiting above 0) | flow | sensor | schedule(flow), explicit sense | #643 | periodic: threshold schedule catches independently changing or aging state |
| projects.i247.sensors.startup-friction (command, audience, maxGroupMessages above 30) | startup-friction | sensor | schedule(act-now), explicit sense | #643 | periodic: threshold schedule catches independently changing or aging state |
| projects.i247.sensors.coordinator-turn-rate (audience) | coordinator-turn-rate | sensor | explicit sense; schedule when configured | #643 | periodic: threshold schedule catches independently changing or aging state |
| scheduling.schedules.flow (interval 300s, sensors flow, coordinator audience, threshold) | flow | sensor | schedule(flow) | #643 unit, #644 delivery | periodic: threshold schedule catches independently changing or aging state |
| scheduling.schedules.quotas.sensors capacity, interval 900s, changed, audiences | capacity | sensor | schedule(quotas) | #634 collector, #643 unit, #644 delivery | both: action decisions and periodic quota/budget alerts reuse sensor data |
| scheduling.schedules.act-now startup-friction, interval 900s, threshold | startup-friction | sensor | schedule(act-now) | #643 unit, #644 delivery | periodic: threshold schedule catches independently changing or aging state |
| operatingRules.head-contains-main text/appliesTo/until/source | head-contains-main | rule | briefing,turn(deliver),handover | #641 | at-delivery: verb/stage/event needs current binding, result or prerequisite facts |
| workflow.entry.method / startsWith.feature | workflow-entry | context | briefing,start | #636 | start: briefing renders session/config guidance; invalidate after relevant changes |
| workflow.stages.implementation entry/output; transition ci when Candidate pushed and local gate passes | stage-implementation | context | briefing,stage-entry(implementation) | #636 | at-delivery: verb/stage/event needs current binding, result or prerequisite facts |
| workflow.stages.ci entry/output; transitions review Required CI passes, implementation CI fails and code needs correction | stage-ci | context | briefing,stage-entry(ci),event(CI-failed) | #636 graph, #632 CI facts | start: briefing renders session/config guidance; invalidate after relevant changes |
| workflow.stages.review entry/output; transitions delivery Review approves, implementation Review requests changes | stage-review | context | briefing,stage-entry(review),event(returned) | #636 | start: briefing renders session/config guidance; invalidate after relevant changes |
| workflow.stages.delivery entry/output; transitions done Merge and issue closure verified, ci Current-base CI needs refresh, implementation Candidate needs conflict resolution or correction | stage-delivery | context | briefing,stage-entry(delivery),event(delivered) | #636 graph, #641 facts | at-delivery: verb/stage/event needs current binding, result or prerequisite facts |
| workflow.stages.done entry/output, terminal | stage-done | context | briefing,stage-entry(done) | #636 | start: briefing renders session/config guidance; invalidate after relevant changes |
| githubReadiness.taskDefaults.scopeLabel | issue-scoped-delivery | context | turn(task-status,pr-status) | #636, #638 projection | start: briefing renders session/config guidance; invalidate after relevant changes |
| taskDefaults.outcomes.TASK-IMPL meaning/next | outcome-implementation | context | briefing,stage-entry,turn(task-status) | #636 | start: briefing renders session/config guidance; invalidate after relevant changes |
| taskDefaults.outcomes.TASK-CHECK meaning/next | outcome-ci | context | briefing,stage-entry,turn(task-status) | #632 facts, #636 outcome | start: briefing renders session/config guidance; invalidate after relevant changes |
| taskDefaults.outcomes.TASK-REVIEW meaning/next | outcome-review | context | briefing,stage-entry,turn(task-status) | #636 | start: briefing renders session/config guidance; invalidate after relevant changes |
| githubReadiness.decisions.review criterion/marker/verdicts/required/kind/guidance | independent-review | check | stage-entry,turn(review) | #636; #638 readiness projection | at-delivery: verb/stage/event needs current binding, result or prerequisite facts |
| roles.*.context entries: implementer worker-protocol why; reviewer worker-protocol and task-verbs why; acceptor task-verbs why | role-context | context | briefing | #640 | start: briefing renders session/config guidance; invalidate after relevant changes |
| projects.i247.context entry/directory/product/architecture/reference | project-context | context | briefing | #640 | start: briefing renders session/config guidance; invalidate after relevant changes |
| deliveryAuthority.scope text/kind/threadId | scope-decision-owner | context | briefing,event | #641 | start: briefing renders session/config guidance; invalidate after relevant changes |
| roles.* language/agentLanguage/human; alias if set | communication-language, human-contact, sender-template | context | briefing,event | #628 resolution, #642 channel consumption | start: briefing renders session/config guidance; invalidate after relevant changes |
| supervision.maxActiveImplementers / featureFreeze | supervision-slots, feature-freeze | rule | briefing,turn(task-new,board) | #640 | start: briefing renders session/config guidance; invalidate after relevant changes |
| priorities urgentMessages / rank / blocksOtherDeliveries / ciPrecedence / useCapacityReserve | priority-policy | rule/check projections | turn(task-assign,ci-dispatch,deliver),event | #636, #632, #641, #634 respective predicates | at-delivery: verb/stage/event needs current binding, result or prerequisite facts |
| capacity.throttle provider/GitHub windows, thresholds, strategies; capacity.github.reserve | capacity-admission | check | turn,event | #634; #628 throttle implementation | at-delivery: verb/stage/event needs current binding, result or prerequisite facts |
| policy.ciWaitInitialMs / ciWaitMaxMs; ci runners/precedence/localCheck | ci-operation | rule | turn(ci-status,ci-dispatch),stage-entry | #632 | start: briefing renders session/config guidance; invalidate after relevant changes |
| stalled ageHours/ownReturns/externalReturns | stalled-triage | sensor | turn(board,task-status),event | #636 | periodic: threshold schedule catches independently changing or aging state |
| verification.quality target/timeoutMs | exact-quality-gate | check | turn(verify),stage-entry | #633 | at-delivery: verb/stage/event needs current binding, result or prerequisite facts |
| notifications.channels.owner-telegram events/driver/secret-file references | owner-notification | context | schedule,event | #642 | start: briefing renders session/config guidance; invalidate after relevant changes |
| scheduling command/alias/threads | schedule-routing | context | schedule | #644; sender labels grant no authority | start: briefing renders session/config guidance; invalidate after relevant changes |

Configuration workflows stay the source for their texts: project overrides do
not copy stage conditions into a second policy table. `stage-*` context units
adapt the graph to consumers; conditions remain prose. The interim
head-contains-main unit retains its #125 provenance and maps to typed issue-closed
expiry. Observe expiry and the active delivery strategy before rendering it;
do not resurrect an obsolete head-contains-base rule in merge-result mode.

The bootstrap imports below contribute more rule strings. All property paths
(including alternate human-contact branches) are included; values are read from
the owning source rather than copied into this inventory.

| Imported source/property paths | Unit(s) | Kind | Delivery | Owner | Freshness: delivery point + reason |
| --- | --- | --- | --- | --- | --- |
| config/coordinator-policy.ts scope | coordinator-scope | rule | briefing | #640 | start: briefing defines the role boundary from configured permissions |
| config/coordinator-policy.ts wakeup[0..2] | coordinator-wakeup | rule | briefing,turn,schedule | #640 | both: inspect the owned alarm for actions and independent scheduled wake-ups |
| config/coordinator-policy.ts events[0..6] | coordinator-reconcile | rule | event,turn | #640; #636 task predicates, #630 publication integrity | at-delivery: each event must reconcile current canonical owners and exact evidence |
| config/coordinator-policy.ts handoff | coordinator-handoff | rule | turn,event | #640 | at-delivery: resolve actual recipient, assignment, runtime and launch settings |
| config/coordinator-policy.ts recovery | coordinator-recovery | rule | turn,event | #640 | at-delivery: observe settled effects and current alarm/thread state before recording |
| config/coordinator-policy.ts intervention | owner-intervention | rule | event,turn | #640 | at-delivery: current authorized stop/resume state governs each action |
| config/supervisor-guidance.ts identity, duties, limits | supervisor-identity, supervisor-duties, supervisor-limits | rule | briefing | #640 | start: briefing renders session/config guidance; invalidate after relevant changes |
| supervisor-guidance.ts startup.start/recovery/tick | supervisor-start | context | briefing,event | #640 | start: briefing renders session/config guidance; invalidate after relevant changes |
| supervisor-guidance.ts coldStart.cadence/review/evidence | cold-start-review | rule | briefing,schedule | #640; #643 startup-friction observation | periodic: threshold schedule catches independently changing or aging state |
| supervisor-guidance.ts loadCheck.cadence/coordinator/conflicts/ci/record, including human none record variant | supervision-load | rule | briefing,schedule | #640; #643 observations, #644 delivery | periodic: threshold schedule catches independently changing or aging state |
| supervisor-guidance.ts findings.command/input/rows | finding-lifecycle | rule | briefing,turn(finding) | #636 | start: briefing renders session/config guidance; invalidate after relevant changes |
| supervisor-guidance.ts ownerRules, slots, freeze | supervisor-owner-rules, supervision-slots, feature-freeze | rule | briefing,turn | #640; #636 task operations | start: briefing renders session/config guidance; invalidate after relevant changes |
| supervisor-guidance.ts control.ticks/tickRecord/stop/resume | supervisor-control | rule | briefing,event | #640; T3 executes controls | start: briefing renders session/config guidance; invalidate after relevant changes |
| supervisor-guidance.ts checkout, adr | supervisor-checkout, adr-route | rule/context | briefing,turn | #640; #635 catalog commands | start: briefing renders session/config guidance; invalidate after relevant changes |
| resolveSupervisorGuidance duties/questions/contact, maxActiveImplementers and featureFreeze unknown variants | human-contact, supervision-slots, feature-freeze | context | briefing | #640 | start: briefing renders session/config guidance; invalidate after relevant changes |
| cli/command-catalog.ts roleCommands, decisionNotesGuidance | command-route, decision-notes | context/rule | briefing,turn | #627 descriptors, #636 decision notes | at-delivery: verb/stage/event needs current binding, result or prerequisite facts |
| config/operating-rules.ts operatingRules rendering/state/expiry; config/policy.ts nondefault value projection | operating-rule adapters / rule; policy-values / context | rule/context | briefing,handover | #628 definitions, #640 consumer | start: briefing renders session/config guidance; invalidate after relevant changes |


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

## Working-rule reconciliation: current #571 and pending deltas

The #571 rows below describe landed behavior in main `176276b1` (PR #631),
including the current tool-side rules outside bootstrap. Only #606 and #614
remain pending delivery work; #610/#591 rows are design/interim obligations.
Reconcile against main again when each Go owner ports.

| Source/change | Unit | Kind | Delivery | Owner | Freshness: delivery point + reason |
| --- | --- | --- | --- | --- | --- |
| #571 bootstrap-project selectors omit primary --config, retain explicit alternate config | trusted-invocation | context | briefing | #628; #623 final installed invocation | start: briefing renders session/config guidance; invalidate after relevant changes |
| #571 task-checkout branch-before-start command/refusal | feature-branch | check | turn(task-start) | #636 | at-delivery: verb/stage/event needs current binding, result or prerequisite facts |
| #571 bootstrap-guidance decision route/marker; targeted tests; reuse exact-SHA CI; decision failure routes to implementation owner | decision-command, independent-review, product-acceptance | rule | briefing,stage-entry | #636 | at-delivery: verb/stage/event needs current binding, result or prerequisite facts |
| #571 task-checkout detached exact-SHA decision binding/refusal | decision-checkout | check | turn(review,decide) | #636 | at-delivery: verb/stage/event needs current binding, result or prerequisite facts |
| #571 scheduling/ci pending notice ends turn while waiting | yield-while-waiting | rule | briefing,turn(ci-status),event | #632 CI, #640 briefing | at-delivery: verb/stage/event needs current binding, result or prerequisite facts |
| #571 decision-notes.ts notes diagnostics; pr-body-input.ts summary/notes limits | publication-limits | check | turn(decide,task-impl) | #636 decisions, #638 PR presentation | at-delivery: verb/stage/event needs current binding, result or prerequisite facts |
| #571 ci-recovery-guidance.ts conflict path integration → local check → push → dispatch once → green CI → task-impl → narrow re-check | ci-failure-recovery | rule | turn(ci-status),event(returned) | #632 | at-delivery: verb/stage/event needs current binding, result or prerequisite facts |
| #606 PR #637 host-load builtin, generic sensors.at and verb notices, shared schedule brief | host-load-launch | sensor | turn(task-assign,board),schedule | #643; #644 delivery | both: action/event observations and schedule alerts must share current facts |
| #614 compact/human channel formatter and timezone/language/format selection | channel-format | context | schedule,event | #642; #628 renderer contract | start: briefing renders session/config guidance; invalidate after relevant changes |
| #610 supervisor bundling example | bundle-small-tasks | rule | briefing,turn(task-new,board) | #636 registration; #640 consumer | start: briefing renders session/config guidance; invalidate after relevant changes |
| #591 dispatch-before-wait interim instruction | ci-dispatch-before-wait | rule | turn(ci-status) | #632; until observed #591 closed | at-delivery: verb/stage/event needs current binding, result or prerequisite facts |

## Known delivery gaps after the #571 probe

The [corrected post-landing probe](https://github.com/maddevsio/i247/issues/571#issuecomment-6901249248)
ran the built CLI at `176276b1` and confirmed that all three agents saw the full
briefing. Five of seven original divergences were fixed; detached checkout and
limits/conflict-order planning remained partial. This supersedes the earlier
claim that every probe saw only an output tail. Launcher rebuild-wait output
crowding the briefing is a separate observed delivery concern, not the proven
cause of the remaining checklist gaps.

The following rows are **known delivery gaps**, not missing implementations of
all underlying checks. #571's landed tool rules remain current in the table
above. The [supervisor carry-forward](https://github.com/maddevsio/i247/issues/571#issuecomment-6901328163)
assigns the immediate text-briefing/probe fixes to [#649](https://github.com/maddevsio/i247/issues/649).
The Go units below retain that obligation when their owning slices port; #610
adds documentation only. A future #649 fix is not marked shipped without its
landing and live-probe evidence.

| Probe gap / current source | Unit / kind | Required replacement | Go owner / immediate follow-up | Freshness: delivery point + reason |
| --- | --- | --- | --- | --- |
| (a) Decision agents plan exact-head review with --checkout, but omit git switch --detach SHA; task-checkout.ts already validates detached candidate binding | decision-checkout / check plus addressed command context | Render the concrete detach command from the current candidate SHA and verified worker worktree; include it before the review/decision command | #636 predicate and command unit; #640 briefing consumer; #649 short-line/live probe | at-delivery: stage-entry or review/decide notice must target the actual candidate and checkout |
| (b) Implementer's task-impl plan omits the notes limit; pr-body-input.ts already owns configured publication limits | publication-limits / check plus addressed rule | Render githubReadiness.prBody.notesLimit or the publisher's owning default, currently 400 in the probe; keep it distinct from the reviewer's 16000-character decision-notes limit | #638 publication limit; #636 task-impl route; #640 consumer; #649 briefing/probe | at-delivery: task-impl notice must report its actual configured limit; startup guidance renders the same binding |
| (c) Implementer's plan omits merge-main → CI → task-impl → narrow independent re-check; ci-recovery-guidance.ts already carries this recovery hint | ci-failure-recovery / rule | Render observed default branch and configured local check: integrate base/conflict resolution → local check → push → dispatch once per ci-status hint → green exact-candidate CI → task-impl → narrow re-check | #632 CI recovery unit; #636 result/review route; #640 consumer; #649 briefing/probe | at-delivery: conflict/CI-return event or verb notice needs the current branch, candidate and workflow prerequisites |
| (d) Generic acceptance-packets wording in bootstrap-guidance.ts policyGuidance still reaches implementer although acceptance is off | scope-decision-owner / context, workflow-applicable | Render scope routing from deliveryAuthority; include acceptance-packet routing only when the resolved workflow actually requires a configured product-acceptance decision; otherwise omit that clause and state no acceptance decision for the role | #628 applicability; #636 workflow/decision facts; #640 briefing consumer; #649 immediate fix | start: briefing derives addressed decision guidance from current workflow; invalidate on workflow/config changes |
| Launcher rebuild/wait progress can crowd the briefing out of the agent's view; distinct from the corrected full-output probe | briefing-delivery-budget / context | Keep stdout briefing complete and bounded, use short stderr build/wait notices, order role-relevant rules first and point to detail sections; do not infer truncation solely from an incomplete checklist | #627 launcher/command contract; #628 budget renderer; #640 consumer; #649 delivery/probe | at-delivery: each briefing invocation must fit the actual output channel even during rebuild |

Acceptance is disabled in the current factory workflow. Scope questions still go
to the configured decision owner; that routing does not itself create a product
acceptance stage. Unit applicability and rendered wording must follow the same
resolved workflow used by tool admission. Closure evidence for these gaps belongs
to #649's tests and live probe, not to this migration-map entry.

## Prose duplicates and their single-source replacements

This is a source inventory, not a new set of operating values. “Literal” marks
text that presently repeats an installation value or environment assumption;
“rendered” marks an existing good source binding to preserve when porting.
“Unbound” marks tunable prose with no current config field: its Go owner must
register one typed unit param with the current behavior as its binary default,
then render that param rather than inventing a second setting. No TS config
field or runtime behavior is introduced by this documentation.

| Current prose/source | Duplication or assumption | Replacement and owning source | Unit / Go owner | Freshness: delivery point + reason |
| --- | --- | --- | --- | --- |
| bootstrap-guidance.ts structureGuidance; docs/code-quality.md and AGENTS structure limits | Literal complexity/function/depth/module values repeat tooling settings | Render scanner-owned values from their descriptors; consolidate currently prose-only structure limits into one mandatory descriptor with unchanged values, never project-overridable weaker copies | structure-limits / #633, #627 gate descriptors | start: briefing conveys configured structure contract; refresh on descriptor revision |
| bootstrap-guidance.ts policyGuidance feature branch text; worker-protocol.md PR target and examples | Literal main/origin/main assumes the default branch | Observe repository default-branch fact through existing metadata adapter; read current branch/worktree live; render selected target | feature-branch / #636 | at-delivery: task-start needs actual branch/worktree |
| config operatingRules.head-contains-main text | Literal origin/main and prescribed CI/result sequence duplicate branch/strategy/workflow | Render observed default branch, configured delivery strategy and resolved workflow; retire expired rule using observed #125 state | head-contains-main / #641 | at-delivery: deliver needs current base, strategy and expiry |
| ci-recovery-guidance.ts git merge origin/main and conflict next text | Literal default branch and tool order | Render actual repository branch, configured localCheck, current candidate and workflow-derived result/re-check hints | ci-failure-recovery / #632 | at-delivery: conflict recovery must target current branch and candidate |
| bootstrap-guidance.ts runtime/readiness command templates, taskHandoffs, handover and capacity commands | Session/worktree placeholders require manual copying | Read invoking thread id, actual cwd/worktree and checkout binding; render current issue/PR/revision selectors from trusted assignment | command-route / #627, #636 | at-delivery: each invocation needs actual selectors, never inferred authority |
| bootstrap-project.ts trusted launcher/config selectors; worker-protocol.md runtime path prose | Captured executable/config paths can survive relocation or config switch | Read selected runtime path live; use installed PATH command in Go; resolve selected config from cwd/explicit override (#623) | trusted-invocation / #628, #623 | at-delivery: runtime/cwd selection may change between invocations |
| supervisor-guidance.ts startup.start, coldStart.review and findings.command | Literal supervisor role in commands | Render the resolved role/profile/permission audience from config rather than requiring that role's spelling | supervisor-start, finding-lifecycle / #640, #636 | start: briefing uses selected topology; invalidate on config changes |
| communication-rules.json relay and assignment audiences; bootstrap-guidance.ts coordinator/supervisor wording | Literal role labels can diverge from configured topology | Resolve audience through topology.coordinator, supervision permissions and configured decision owner; render current role labels | communication-relay, communication-assignment / #642 | start: briefing describes current role topology |
| bootstrap-guidance.ts communicationGuidance supervisor.threadId; coordinator-policy.ts handoff | Rendered destination mixed with fixed role/command wording | Preserve configured supervisor thread reference; render current destination and canonical assignment session at each send | question-routing, coordinator-handoff / #640, #642 | at-delivery: a replacement thread must not receive stale routing |
| bootstrap-guidance.ts artifactGuidance; communication.ts language fallbacks | Already rendered project/role language values; must not become copied English/Russian rules | Keep project language → role reply language → agentLanguage resolution; human channels use configured human language | artifact-language, communication-language / #628, #642 | start: language is session/config context |
| communication.ts alias and message-alias.ts | Templates and alias suffixes can be copied into messages | Render alias from effective config and canonical current assignment; labels never authorize sends | sender-identity / #642 | at-delivery: cycle/replacement alias can change |
| communication.ts queue extension | Already rendered priority names; prone to a second urgent priority list | Project priorities.urgentMessages is the only source; rule params bind the projection | steer-only-urgent / #642 | start: briefing renders config; action delivery refreshes after config change |
| bootstrap-guidance.ts validationChecks local/failure text | Already rendered quick/check selection; do not freeze one command in rules | Bind project.ci.localCheck and configured verification target; decision roles retain targeted-test route from descriptors | local-quality / #633 | start: guidance renders configured check route |
| bootstrap-guidance.ts resultPublication/acEvidenceGuidance; worker-protocol.md fixed gate examples | Some templates are generated; fixed CI/review/acceptance sequence can drift | Resolve workflow stages, required outcomes and configured decisions; keep fixture examples explicitly illustrative | result-publication, ac-evidence / #636 | at-delivery: task-impl must use current configured prerequisites |
| bootstrap-guidance.ts decision route, verdict and NOTES text; worker-protocol.md Review header | Already rendered marker/verdicts/limit in #571; literal guide header is an example | Keep decisions registry and policy.decisionNotesCharacters as owners; render exact current purpose/marker/verdict | decision-command, decision-notes / #636 | at-delivery: publication checks current decision assignment and limits |
| pr-body-input.ts limit diagnostics; docs/task-verbs.md notes prose | Limit can be copied as 400 in coordinator messages | Render githubReadiness.prBody summaryLimit/notesLimit and owning publisher defaults into diagnostics; no fixed operator reminder | publication-limits / #638 | at-delivery: active publisher validates the actual input and configured limits |
| bootstrap-guidance.ts attachment path and five-minute expiry phrase | Literal .state/attachments and approximate signed-URL lifetime | Read actual bound worker root; use configured/output-selected attachment destination and returned expiry fact, unknown if unavailable | task-attachments / #636 | at-delivery: links and checkout locations may expire/change |
| bootstrap-guidance.ts ten-minute hung-check advice; worker-protocol.md same wording | Unbound operational duration in two prose sites | One ci-failure-recovery param/default owned by #632, rendered in both notices; actual run state comes from CI sensor | ci-failure-recovery / #632 | at-delivery: current run observation and rendered policy determine advice |
| supervisor-guidance.ts coldStart.cadence daily and loadCheck.conflicts last-day window | Unbound cadence/window repeated as practice | One typed cadence/window per unit, binary defaults preserving current practice; project can override | cold-start-review, supervision-load / #640 | periodic: schedule supplies due context; no prose-driven polling |
| supervisor-guidance.ts loadCheck.record and resolver human-none variant | Literal finding #147 binds every project to this factory's issue | Render configured project finding/reference or omit when absent; keep canonical observed finding link in facts | supervision-load / #640, #636 | periodic: configured supervision delivery chooses the current project reference |
| coordinator-policy.ts nativeScheduleIntervalMs; handover/tick prose | Cadence/alarm ids can be copied into private operator context | Render cadence from owning descriptor/config; inspect the owner-bound T3 alarm for current id/state, never fabricate or duplicate | coordinator-wakeup / #640 | both: startup/action inspection and periodic wake-up must use the same owned alarm |
| supervisor-guidance.ts maxActiveImplementers unknown text versus config supervision.maxActiveImplementers | Prose can ask for a value already in config | Render configured ceiling; sensor computes free slots from current canonical assignments; missing ceiling stays unknown | supervision-slots, free-implementer-slots / #640, #643 | at-delivery: assignment consumes current available slots |
| supervisor-guidance.ts freeze and slots; bootstrap supervision projection | Already binds featureFreeze/slot settings; prose could restate them | Render effective supervision.featureFreeze and maxActiveImplementers, keeping setting separate from observed free slots | feature-freeze / #640 | start: configuration defines permitted scope; refresh on config changes |
| Unwritten load rule described by #606 and #610 | Literal load threshold in operator prose | One host-load sensor supplies live load5/CPU facts and configured thresholds to every channel/point | host-load-launch / #643 | both: launch notice/stage entry and threshold schedule need the same collector |
| flowBrief and config flow waitingMinutes/thresholds; messages quoting idle capacity | Current renderer correctly uses facts; copied counts/age would become stale | Preserve flowFacts board projection, configured waitingMinutes/thresholds and observed timestamp; never store rendered counts as the next decision input | flow / #643 | periodic: work can age while all agents are idle; threshold schedule wakes coordinator |
| capacity briefs/digests and operator quota/reset reminders | Live percentages/reset times must not become prose policy values | Provider sensor observations with timestamp/freshness bounds; render current quota/reset facts and configured thresholds | provider-quota / #634, #643 | both: launch decisions and independent quota/reset changes need action and schedule delivery |
| capacity GitHub remaining-budget/reserve messages | Budget and configured reserve are distinct; copied budget ages immediately | Read current GitHub accounting/rate-limit sensor; bind reserve/thresholds from effective config | github-budget / #634, #643 | periodic: external consumption changes budget without an agent action; hard transport admission also reads its own facts |
| flow runner counts / handover claims about idle runners | “N runners free” is an estimate, not durable environment knowledge | Read current board CI jobs and configured ci.runners; render source completeness and board-derived occupancy limitation | runner-occupancy / #643 | both: action notices and threshold flow delivery share observed occupancy |
| bootstrap handover/report readiness summaries | Stored head/base or approval can become stale before review/delivery | Read exact current candidate/head/base tuple and evidence from owning adapters at decision time; historical report stays timestamped evidence | candidate-freshness / #632, #638, #641 | at-delivery: review/deliver must validate the current tuple |
| stalled hints / operator task-age statements | Copied ages/return counts and thresholds drift | Stalled sensor computes age with injected delivery clock and canonical history; thresholds bind project.tasks.stall | stalled-triage / #636, #643 | periodic: age crosses thresholds while nobody acts |
| worker-protocol.md clean-main runtime assumptions / operator dirty-checkout reports | Yesterday's clean/dirty state cannot authorize today's write | Live worktree/status sensor at the selected primary checkout, with scoped filesystem/process ports | primary-checkout-state / #633, #643 | both: startup/write notices and schedule can detect changes without copied status |

The sensor rows are projections of existing collectors or explicit Go migration
obligations, not claims that new TS sensor ids already exist. The runtime-state
list gives each value its own freshness contract even where today's `capacity`
or `flow` response bundles several values. A shared snapshot may serve several
such units without duplicate reads. Config-only labels/paths can be start-class;
actual branch, thread ownership, checkout state and candidate facts are read at
delivery. Static example numbers in docs remain clearly fixed fixtures.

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

## TypeScript v1 migrated rows (#671)

| Previous source | Registry unit | Current delivery and value owner |
| --- | --- | --- |
| coordinator-policy delivery batch sentence | delivery-batching | briefing and task-assign/board/deliver-queue; delivery.batch.max |
| host-load launch threshold advice | host-load-launch | briefing and task-assign/board; sensors.host-load.thresholds; existing sensor retains live collection |
| supervisor small-task bundling practice | bundle-small-tasks | briefing and task-new/board; typed minBundle/maxBundle overrides, disableable |
| communication-rules queue text and priority extension | steer-only-urgent | briefing and turn; priorities.urgentMessages |
| bootstrap validation dispatch-before-wait clause | ci-dispatch-before-wait | briefing and ci-status/ci-dispatch; owning CI prerequisites |

These five rows are implemented in TypeScript. Other rows above remain migration
inventory; they do not expand #671 or introduce Go work.
