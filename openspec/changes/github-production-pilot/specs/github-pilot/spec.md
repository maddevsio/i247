## ADDED Requirements

### Requirement: GitHub-only pilot facts
The pilot SHALL use GitHub as sole durable production-fact authority and preserve legacy assignments and reconciliation history.

#### Scenario: Requirements changed
- **WHEN** current MAIN requirements differ from the assigned snapshot
- **THEN** the owner records explicit reconciliation with the new snapshot/hash before implementation or acceptance
- **AND** earlier snapshots remain history

### Requirement: Readiness rendering and publishing
The system SHALL render project-configured stable outcome rows through read-only pr-status and explicitly publish through pr-status-update without inventing independent verdicts.

#### Scenario: Missing observations
- **WHEN** CI, cycle or independent evidence is missing or an API fails
- **THEN** status remains unknown/pending or the command fails visibly without stale success

#### Scenario: Managed publication
- **WHEN** the configured sole writer publishes
- **THEN** human prose is preserved, malformed markers and changed observations abort, exact readback is verified and identical output causes no write
- **AND** explicit text accompanies ✅ passed / ❌ failed / ⏳ pending / ⛔ blocked / ❔ unknown icons without an expanded legend after the table

### Requirement: Event-driven bounded coordination
The configured coordinator SHALL reconcile, dispatch and yield using replies as the primary path, including after role rename.

#### Scenario: Disabled alarm and stale reminders
- **WHEN** root disables the owner-bound alarm after accumulated ticks
- **THEN** workers continue, no enable/reset occurs and stale reminders do not repeat launches/approvals/reports
- **AND** root alone later decides reuse of the same alarm after a settled safe checkpoint

#### Scenario: Recovery acceptance
- **WHEN** root later requests fresh context in the same thread
- **THEN** canonical facts, active owners, actual T3 refs and the disabled owned alarm are recoverable without copying old chat
- **AND** an independent observer records actual dispatch/yield/resume pass or fail

### Requirement: Separate coordinator declaration
The sample configuration SHALL bind the configured coordinator role to a separate codex/gpt-6.1-terra profile without changing shared default/specialist profiles or introducing an options framework.

#### Scenario: Bootstrap with renamed coordinator
- **WHEN** the coordinator role is renamed through configured topology
- **THEN** bootstrap retains the separate declared Terra profile and specialists retain their default profile
- **AND** actual model application and medium reasoning effort remain T3 runtime responsibilities with no automatic adapter
