## ADDED Requirements

### Requirement: Self-sufficient role startup
The factory SHALL expose make context-get ROLE=<configured-role> PROJECT=<project>
with optional CONFIG and return standard role instructions, process policies,
tools, profile and product/technical context pointers without requiring a
coordinator-written prompt. Additional task context SHALL be optional subordinate
input and SHALL NOT override policy or grant runtime authority.

#### Scenario: Standard bootstrap without additional input
- **WHEN** a specialist runs context-get with a configured role and project only
- **THEN** versioned JSON supplies standard instructions and relevant configured process rules without a task prompt or database

#### Scenario: Arbitrary configured role
- **WHEN** a configured role is named worker or another valid identifier
- **THEN** instructions and tools derive from that role's capabilities rather than a hardcoded worker role

### Requirement: Read-only bounded startup contract
Startup context SHALL open no production database, claim no assignment and
change no immutable runtime role identity. Output SHALL be bounded to 16384
UTF-8 bytes, with complete failure for oversized output or invalid selectors.
Task operations SHALL require explicit structured task/assignment references;
startup SHALL NOT invent or infer an assignment.

#### Scenario: Authority and output rejection
- **WHEN** startup is given unknown selectors, DB/session overrides, a positional prompt or oversized configured context
- **THEN** the command fails without partial JSON or production-state changes

### Requirement: Fail-closed JSCPD scans
The project SHALL pass make check before work is accepted. It SHALL include
tests, 100% statements, branches, functions and lines coverage, separate JSCPD
clone and dead-code runs with zero findings, typechecking and build validation
without suppressions. Both scanners SHALL reject empty scans; dead-code analysis
SHALL include authored runtime, tests and executable tooling.

#### Scenario: Failed metric or empty scan
- **WHEN** coverage is below 100%, either scanner finds an issue, or a scan is empty
- **THEN** make check fails and the change cannot be accepted
