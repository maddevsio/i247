---
name: Task
about: A bounded task with scope and verifiable acceptance criteria
labels: needs-analysis
---
<!-- For task-new and task-edit INPUT, use the four sections below.
The tool writes Found in: from --found-in (preserved on edits), execution status
and production metadata. Do not repeat these header lines in INPUT.
Set parent, dependencies, priority and type through native metadata switches.
For ci.localCheck: quick, replace make check in the final AC with make quick.
Omit front matter and comments from INPUT. -->

## Problem / goal

Describe the problem and the expected result.

## In scope

- Name the artifact expected in the PR and how to verify it.

### After implementation

- List one observable change per line for each affected person, agent, or component. Link applicable ADRs and identify the decision that applies.

### Expected contracts

- When a contract changes, identify the recipient or interface, the input or condition, and the observable result.
- Name scenarios and include representative success, partial-result, and failure output where applicable. Reference those scenario names in the acceptance criteria.
- For a bug, record reproduction steps, actual output, impact, expected output, and available version, environment, and log evidence.

## Out of scope

- Describe what this task excludes.

## Acceptance criteria

- [ ] **AC-01** — Replace with a verifiable criterion.
- [ ] **AC-02** — make check and CI check green on the head SHA; independent review.
