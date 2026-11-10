## ADDED Requirements

### Requirement: Configurable topology
The service SHALL validate versioned configuration defining project pointers,
execution profiles, roles, stages, transitions and permitted assignments.

#### Scenario: Invalid reference
- **WHEN** a stage names an undeclared role or a project names an unknown process
- **THEN** startup fails before production state is changed

### Requirement: Role-bound agent tools
The service SHALL fix actor identity from MCP startup configuration and expose
only that role's tools, enforcing authority again during dispatch.

#### Scenario: Coordinator cannot author worker results
- **WHEN** the coordinator attempts to submit implementation or review evidence
- **THEN** the call is rejected without changing the task

### Requirement: Durable assignments
The service SHALL persist tasks, assignments, session bindings and history in
SQLite and atomically arbitrate claims for the same available work.

#### Scenario: Concurrent claim and restart
- **WHEN** two actors claim one available assignment and the service restarts
- **THEN** only one actor owns it and that ownership survives reopening the DB

### Requirement: Verified readiness
The service SHALL accept work only when required evidence and independent review
are present for the exact current task revision and the transition is permitted.

#### Scenario: Stale evidence
- **WHEN** a task revision changes after checks and review were submitted
- **THEN** those results cannot satisfy acceptance for the new revision

### Requirement: Independent specialist dialogs
The service SHALL represent specialist work as independent top-level T3 dialogs
with explicit assignment bindings and structured outcomes, including user stop.

#### Scenario: Direct human intervention
- **WHEN** a user stops work directly in a specialist dialog
- **THEN** the specialist can record that outcome and production does not claim a completed result

### Requirement: Honest runtime boundaries
The prototype SHALL provide durable launch intents and thread binding or a real
supported T3 adapter, and SHALL report unknown capacity when no provider exists.

#### Scenario: Missing quota source
- **WHEN** capacity is requested without an installed capacity adapter
- **THEN** the response explicitly reports unknown rather than fabricated quota

### Requirement: Bounded project context
The service SHALL resolve declared product and technical context pointers on
demand, enforce project boundaries and return bounded content with provenance.

#### Scenario: Context outside project
- **WHEN** a context pointer escapes its configured project root
- **THEN** retrieval fails without disclosing the outside file

### Requirement: Runnable prototype
The service SHALL expose real MCP stdio tools and a CLI demonstration exercising
manual intake, assignments, evidence, verification and durable task inspection.

#### Scenario: Deferred task-source choice
- **WHEN** the demonstration runs without any external task-management product
- **THEN** manual intake drives the complete configured lifecycle

### Requirement: Uncompromised quality gate
The project SHALL pass make check before work is accepted. It SHALL include tests,
100% statements, branches, functions and lines coverage, zero JSCPD duplication,
zero dead-code findings, typechecking and build validation without suppressions.

#### Scenario: Any quality metric fails
- **WHEN** one coverage dimension is below 100% or either scanner finds an issue
- **THEN** make check fails and the change cannot be marked complete
