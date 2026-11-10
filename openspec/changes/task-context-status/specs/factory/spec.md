## ADDED Requirements

### Requirement: Task-aware read-only startup
The service SHALL support explicit task or assignment selectors with config,
database, role and project references, preserve the database-free baseline, and
emit bounded objective, current revision/state, owner, configured capabilities,
transition requirements, context pointers and separate supervisor/delivery routes.

#### Scenario: Specialist resumes an assignment
- **WHEN** the specialist supplies a current matching assignment reference
- **THEN** one read-only snapshot resolves its task and emits self-contained guidance without claiming work or granting runtime identity

#### Scenario: Selector is stale or foreign
- **WHEN** an assignment is ended, no longer current, belongs to another task, project or role
- **THEN** the command fails without changing production state or emitting partial JSON

### Requirement: Bounded production diagnostics
The service SHALL offer Make status and next commands reading current SQLite
truth without audit history and SHALL NOT infer work-cycle or content readiness
from mere presence of retained evidence.

#### Scenario: Coordinator inspects production
- **WHEN** status or next is requested for a project
- **THEN** at most 20 task summaries and an explicit truncation indicator are returned within 16384 UTF-8 bytes or the command fails with a narrowing instruction

#### Scenario: Runtime inputs changed
- **WHEN** a runtime source is newer or an emitted module is missing
- **THEN** Make rebuilds before the command and keeps build diagnostics off JSON stdout
