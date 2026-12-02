---
id: declarative-workflow-model
title: Declarative workflow model
status: accepted
date: "2026-11-14"
tags: [configuration, roles, language-neutral]
decided_by: Product owner direction in issue 439
issues: ["https://github.com/maddevsio/i247/issues/439"]
supersedes: []
superseded_by: null
---

## Context

- Issue #439 authorizes a declarative foundation for the configurable-process principle.
- Tooling currently hard-codes the implementer → CI → review → acceptance → delivery route.

## Decision

- Model — optional project workflow names an initial stage and a stage dictionary.
- Stages — declare owner, entry conditions, output, criteria, transitions and terminal status.
- Conditions — entry conditions are conjunctive prose; transition conditions describe alternatives, never executable expressions.
- Ownership — reference configured roles, a githubReadiness.decisions key, or topology.coordinator.
- Decisions — inherit roles and criterion from the policy; verdicts, independence and all/any semantics remain there.
- Criteria — reference taskDefaults.outcomes; meanings, sources and delivery requirements remain owned by those rows.
- Outputs — describe expected artifacts, including delivery artifacts without a criterion.
- Topology — continues to own the coordinator; the workflow owns the handoff graph.
- Current route — implementation, CI, review, acceptance, delivery, then terminal done with no outgoing transitions.
- Return paths — CI failure and negative decisions return to implementation; delivery may return to CI or implementation.
- Gates — stages describe normal handoffs without introducing serialization locks or replacing exact-revision gates.
- Alternative fixture — a compact installation uses one independent review policy without a separate acceptance stage or role.
- Validation — reject unreachable stages, dangling roles, unknown transition destinations and missing criteria.
- Reference checks — also reject unknown decision keys and initial stages using the same diagnostics.
- Diagnostics — reuse config path, problem, expected correction and example, without a second formatter.
- Read API — src/config/workflow.ts resolves roles and outcome rows; absent workflow returns undefined for legacy projects.
- Adoption — existing process tooling retains its behavior; issues #440 and #442 adopt the model separately.

- Executable route — `workflow.management` enables one task graph. Transition conditions name engine outcomes. Stage IDs remain configurable.
- Operation binding — A stage owner selects the operation through a role, a decision policy, or the required CI contract.
- Management routes — The entrypoint, blocker recipient, schedules, assignment owner and delivery owner are set separately.
- Runtime gates — Operations check permissions and evidence at their boundaries.
- Scheduler compatibility — External scheduler installations retain their scheduler and descriptive workflow configuration.
- State — Declarative management cutover starts with fresh state.

## Why

- References keep existing policy in one place instead of creating competing sources.
- Plain conditions describe today's process without designing an engine before field trials demonstrate need.

## Consequences

- Loading — config loading and config check reject malformed models.
- Authority — model changes alone cannot grant authority, publish evidence or transition a task.
- Scope — no scheduler, expressions or execution state are introduced.
- Implementation — independent review and product acceptance remain required for this change.

- Admission adoption — [PR #503](https://github.com/maddevsio/i247/pull/503) follows configured workflow prerequisites.
- Stage display — [PR #510](https://github.com/maddevsio/i247/pull/510) uses the model for status and readiness.
- Focused help — [PR #551](https://github.com/maddevsio/i247/pull/551) derives issue-scoped guidance from stages.
- Entry/contact — [PR #562](https://github.com/maddevsio/i247/pull/562) configures workflow entry and role human contact.
- Briefing — [PR #582](https://github.com/maddevsio/i247/pull/582) derives owners and publication timing; no expression engine is added.
