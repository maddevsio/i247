## ADDED Requirements

### Requirement: Direct revision-bound CI observation

The service SHALL offer a bounded explicit GitHub Actions observation through
an authenticated gh command for configured repository, workflow and required jobs.
It SHALL preserve source, full candidate/tested SHAs, run/attempt/job IDs and
observation/source timestamps. It SHALL distinguish no-run, pending, success,
failure, cancelled, stale identity and unavailable evidence.

#### Scenario: Required terminal jobs succeed

- **WHEN** the selected run matches the intended workflow and full SHA, the run
  and every returned job are terminal successful, and every required job exists
- **THEN** the snapshot reports success with exact source evidence

#### Scenario: Evidence cannot establish success

- **WHEN** discovery is empty, jobs are missing or truncated, a job is pending,
  a conclusion is non-success, identity differs, or authentication/API/schema fails
- **THEN** the snapshot reports the corresponding non-success state

#### Scenario: Explicit PR merge identity

- **WHEN** PR merge mode is requested with explicit PR, run and candidate head
- **THEN** current open PR head and merge SHA must match the run/job identity,
  and the output labels merge identity separately from exact head
- **AND** a pull_request run is never accepted as exact-head success

#### Scenario: Event-driven invocation

- **WHEN** an operator invokes the command after a relevant event or tick
- **THEN** it performs bounded direct requests without polling, persistent state,
  watcher dependencies or treating mergeability as success
