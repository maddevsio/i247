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

- List one observable change per line for each affected person, agent, or
  component. Link applicable ADRs and identify the decision that applies.

### Expected contracts

- For each changed contract, identify the recipient or interface, the input or
  condition, and the observable result.
- Name each success, partial-result, and failure scenario. Specify the channel or
  recipient, triggering condition, and CLI command where applicable. Put each
  expected output in its own fenced code block and preserve line breaks. You can
  also use a fenced template such as `Issue {issue}: {reason}`. Define each
  variable and when optional lines appear. State when a scenario produces no
  output or cannot produce a partial result. Refer to the scenario names in the
  acceptance criteria.
- For each new or changed data format, list the fields, types, required or optional
  status, allowed values, and defaults where defined. Include a fenced data example.
- Identify the output text, shape, or fields that must match exactly.
- For a bug, include reproduction steps, impact, version and environment details,
  and available logs. Put actual and expected output in separate fenced code blocks.

## Out of scope

- Describe what this task excludes.

## Acceptance criteria

- [ ] **AC-01** — Replace with a verifiable criterion.
- [ ] **AC-02** — make check and CI check green on the head SHA; independent review.
