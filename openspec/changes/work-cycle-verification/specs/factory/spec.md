## ADDED Requirements

### Requirement: Current-cycle readiness
The service SHALL accept work only when required evidence and independent review
are present for the exact current task revision and work cycle and the transition
is permitted. Historical evidence SHALL remain available without satisfying a
new cycle. Acceptance SHALL be independent of the author and reviewer.

#### Scenario: Stale evidence
- **WHEN** a task revision changes after checks and review were submitted
- **THEN** those results cannot satisfy acceptance for the new revision

#### Scenario: Same-revision rework
- **WHEN** production returns to implementation without changing the revision
- **THEN** old work, checks, review and acceptance cannot advance the new cycle
- **AND** ordinary adjacent stages retain valid current-cycle evidence

### Requirement: Configured Make verification
The service SHALL execute only named project-configured Make targets on an owned
assignment's expected clean checkout and exact revision, persist an attempt before
execution, bound runtime/output, and record automatic results. It SHALL recheck
revision, checkout, ownership and cycle after execution. Failed or stale results
SHALL NOT satisfy readiness. Declared checks SHALL remain explicitly declarations.

#### Scenario: Real project gate
- **WHEN** an implementer runs the configured quality target for the exact clean HEAD
- **THEN** command, bounded result, before/after revisions and provenance are recorded

#### Scenario: Verification rejection
- **WHEN** the command fails or checkout, revision, ownership or cycle changes
- **THEN** the result is nonpassing and cannot satisfy the current transition

#### Scenario: Interrupted execution
- **WHEN** the process exits before completing a durable running attempt
- **THEN** the attempt provides no passing evidence and an explicit retry is a new attempt
