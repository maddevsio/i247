## ADDED Requirements

### Requirement: Bounded advisory capacity command
The service SHALL support a configured argv/cwd JSON capacity source with fixed
timeout and bounded output, without duplicating provider collectors or using a shell.

#### Scenario: Malformed or timed-out source
- **WHEN** the command times out, fails, exceeds its output bound or returns malformed data
- **THEN** capacity is unknown with a bounded fixed reason and no raw output or secrets

### Requirement: Observed sanitized quota
The service SHALL return only sanitized product quota status, windows, resets,
source observation timestamps and freshness, preserving unknown and unavailable.

#### Scenario: Stale observation
- **WHEN** a snapshot or provider observation is future-dated, older than five minutes or last-known
- **THEN** it cannot be reported as current available quota

#### Scenario: Reset during cache reuse
- **WHEN** a quota window resets before a cached snapshot is read
- **THEN** the returned window is expired and its percentages are unknown

### Requirement: Capacity reuse without orchestration
The service SHALL reuse a fresh sanitized result for a dispatch wave, back off
failures, preserve the external source's cache/backoff and never automatically
choose models or block unrelated workflow operations.

#### Scenario: Repeated explicit request
- **WHEN** capacity is requested again within 60 seconds with the same command and cwd
- **THEN** its cached sanitized result is reused without another external command

#### Scenario: Missing source
- **WHEN** capacity is requested without a configured source
- **THEN** quota remains unknown and no command runs

### Requirement: Concise capacity interface
The service SHALL provide a role-authorized Make capacity command with clean JSON
stdout and no production database dependency, sharing the MCP adapter.

#### Scenario: Unauthorized specialist
- **WHEN** an identity without capacity.snapshot requests the capacity command
- **THEN** the request fails before executing the source
