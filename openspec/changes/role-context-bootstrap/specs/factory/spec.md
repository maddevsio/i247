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
- **WHEN** startup is given unknown selectors, DB/session overrides including empty-string values, a positional prompt or oversized configured context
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

### Requirement: Event-driven coordinator policy
The configured coordinator startup SHALL instruct only native T3 wakeup setup,
production reconciliation and advancement, specialist launches, and handling
user intervention. It SHALL forbid coordinator implementation, domain analysis
and specialist review. The policy SHALL follow topology.coordinator after rename
and SHALL NOT assign coordinator duties to specialists or observers.

#### Scenario: Tick or specialist outcome
- **WHEN** a T3 wakeup tick or agent reply/completion arrives
- **THEN** the coordinator reads production.overview, reconciles SQLite state/version, exact-revision readiness, blockers and owners, advances ready configured transitions and routes blocked work to its owner or a required user decision

#### Scenario: Owned wakeup lifecycle
- **WHEN** a coordinator creates or resumes its T3 wakeup
- **THEN** it persists the returned schedule ID with its owner thread/session, inspects and reuses that owned schedule instead of duplicating it, and treats creation as registration rather than delivery or receipt

#### Scenario: Intervention and cleanup
- **WHEN** the user explicitly pauses or stops production, or production completes
- **THEN** owned schedule cleanup is permitted after ownership/result verification, and late ticks or replies cannot resume a persisted hold without explicit authorized resume

#### Scenario: Short reproducible specialist handoff
- **WHEN** a specialist is needed
- **THEN** the coordinator uses native T3 dialogue tools with a short direction, a reproducible make context-get command containing concrete ROLE/PROJECT/CONFIG selectors and structured task/assignment/revision references, while extra task prose stays optional

#### Scenario: Runtime boundary
- **WHEN** the bootstrap emits coordinator policy
- **THEN** no actual schedule is created, SQLite remains production truth, T3 owns wakeups and completion events, delegate task_status polling is forbidden and no factory scheduler, automatic API client or agent-start command is added
