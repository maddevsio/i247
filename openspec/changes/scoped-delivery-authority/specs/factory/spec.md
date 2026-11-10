## ADDED Requirements

### Requirement: Scoped delegated decision owner
Project configuration SHALL optionally declare a delegated product-owner T3
thread and nonempty scope. Standard startup SHALL return the selected project's
owner and scope to all roles, defaulting to the user when unconfigured, without
granting runtime role identity, tools or assignments.

#### Scenario: Project isolation and invalid owner
- **WHEN** one project delegates decisions and another does not, or an owner field is invalid
- **THEN** delegation is emitted only for the selected configured project, the other defaults to user ownership, and invalid configuration fails before state changes

### Requirement: Guarded delivery under delegated authority
Bootstrap SHALL route scope questions and acceptance packets to the configured
decision owner and instruct operators to persist owner/scope for ticks/resume.
A delegated decision SHALL NOT be described as a human action. Delivery SHALL
remain limited to the current approved task and exact independently reviewed
revision, with specialist evidence, real make check and scoped owner acceptance.
Merges SHALL use feature PRs and expected-head guards without admin or bypass.

#### Scenario: Accepted prototype revision
- **WHEN** the root product owner accepts an exact prototype revision under explicit user delegation
- **THEN** the coordinator can perform its guarded merge without repeating a human approval request, records delegated authority, and continues the approved backlog

#### Scenario: Missing evidence or authority
- **WHEN** authority or revision evidence is absent or hosted checks have an empty rollup
- **THEN** missing hosted checks are not reported green, local gates require explicit owner acceptance, and unresolved authority or evidence is routed to the decision owner rather than invented

### Requirement: Sample acceptance correction route
The sample feature process SHALL permit acceptance rework to implementation
through its configured transition and existing task.advance command, preserving
assignment history and audit without direct state edits or engine extensions.

#### Scenario: Corrected revision after acceptance finding
- **WHEN** the coordinator advances acceptance through rework and an implementer submits a different revision
- **THEN** the previous assignment ends, activation/version advance, audit/history persist, and old check/review evidence cannot satisfy readiness for the new revision
