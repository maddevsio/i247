# Architecture

```mermaid
flowchart LR
    T3["T3 Workflows · steps, agents, checkpoints"] -->|request operations| I["i247 · authorization and policy"]
    I -->|bounded reads and authorized writes| G["GitHub · issues, PRs, CI, merges"]
    I -->|record local obligations| S["SQLite · assignments, STOP, pending work"]
    I -->|return facts and outcomes| T3
```

## Design principles

- **Orchestrate in T3.** Workflows sequence steps, invoke agents, and resume from checkpoints. i247 validates authority, assignment scope, and policy before applying an operation. [Workflow execution and recovery](adr/active/t3-workflow-execution-and-recovery.md)
- **Collect facts with sensors.** Bound reads by query size and time, use asynchronous I/O, and return structured results. The workflow or CLI formats them for the recipient. [Sensor development](sensor-development.md)
- **Start with the selected project configuration.** It defines roles, profiles, permissions, workflow settings, and sensors. The task graph selects stage owners and transitions. Management selects the assignment role, schedules and blocker recipient. Operation permissions and assignment ownership govern who can act. [Configuration](configuration.md) · [Operational settings](operational-config.md)
- **Read each fact from its owner.** Use GitHub for PR and merge status, SQLite for local assignments and pending work, and T3 for execution and checkpoint progress.

## Task lifecycle

```mermaid
flowchart LR
    R["READY issue"] --> A["Admit approved scope"]
    A --> I["Implement and submit PR + head SHA"]
    I --> V["Independent review and exact-candidate CI"]
    V -->|accepted and green| M["Verify identity and merge"]
    V -->|changes required| I
    M -->|candidate correction| I
    M -->|base changed| V
    I -->|candidate refused| I
```

Admission checks READY and records the approved requirements snapshot with the
assignment. A configured readiness policy can require a trusted READY event.
The task graph chooses whether review starts before or after green CI. The
workflow returns actionable rework to the same implementer.
Delivery verifies the candidate and the evidence for its head, base, and tested
revision. When a task exhausts its recovery budget, the workflow records the
blocker and releases the queue slot. STOP prevents new admissions and preserves
the assigned worker, candidate SHA, and active stage for recovery.

| Component | Owns | Guide |
| --- | --- | --- |
| T3 Workflows | Management coordination, role turns, task execution, retries and checkpoints | [Coordinator entry](coordinator-entry.md) · [Recovery ADR](adr/active/t3-workflow-execution-and-recovery.md) |
| i247 commands and sensors | Policy checks, authorized operations, bounded observations, and operator-facing output | [Task commands](task-verbs.md) · [Worker protocol](worker-protocol.md) · [Sensor development](sensor-development.md) |
| GitHub | Issue requirements and READY events, PR heads, CI runs, decisions and merge evidence | [GitHub transport](github-transport.md) · [CI verification](manual-ci.md) |
| SQLite | Installation-local assignments and requirement snapshots, queue checkpoints, STOP and outstanding work | [Install and update](install-and-update.md) · [Recovery ADR](adr/active/t3-workflow-execution-and-recovery.md) |

## Configuration and command boundaries

The selected project configuration supplies the tracked structure. i247
applies the selected operational store's overrides and validates the effective
configuration on each invocation. Use `i247 config show` to inspect effective
values and their sources, and `i247 config reference` to find available
settings. Native fields and label-based metadata use the same task command
boundary. [Operational configuration](operational-config.md) ·
[Task metadata](native-metadata.md)

CLI requests share validation across flags, JSON, and Markdown input. Startup
role and session supply the actor identity. i247 checks that identity and the
assignment before a write. Pending publications retain receipts for readback
before another attempt. Progress goes to stderr and structured command results
stay on stdout. [Interfaces](interfaces.md) · [Task commands](task-verbs.md)

## Delivery evidence and recovery

Exact-candidate CI ties checks to a specific head, base, and tested commit.
Delivery rechecks the candidate and current base before merging and verifies the
result afterward. In batch mode, CI tests an ordered merge chain and delivery
verifies each merged prefix before continuing. When an external write has an
uncertain outcome, inspect the recorded intent and GitHub state before retrying.
[Exact-candidate CI](adr/active/exact-candidate-ci.md) ·
[Delivery freshness](adr/active/validate-delivery-freshness-on-the-merge-result.md) ·
[Delivery commands](task-verbs.md)

i247 uses independent code review, product acceptance and merge-result batch
delivery. Example Market uses independent review, head-contains-base CI, and its
configured delivery owner's project merge procedure. Both use the same stage
operations and verify the merged PR and closed issue before releasing delivery.

## Recurring work and observations

Queue polling and periodic role schedules run independently. Managed passes
reuse the role thread, read configured sensors, and acknowledge processed
facts. Separate passes can send a report to a managed recipient. The
installation retains the next due time and pending reports across management
replacement. Installations using the foreground scheduler reconnect through
`i247 schedule loop`. Its lock prevents overlapping writers and its recovery
uses observed process identity. [Periodic T3 roles](configuration.md#periodic-t3-management-roles) ·
[External schedules](external-schedules.md)

Sensors collect facts within configured bounds and report when evidence is
incomplete or unavailable. Workflows and CLI commands use these observations
to inform decisions or report to the configured audience. See
[Configuration](configuration.md) and [Sensor development](sensor-development.md).

## Source placement

| Change | Owning code |
| --- | --- |
| Install, launch or restart a workflow | `src/runtime/` |
| Read readiness or admit work | `src/sensors/` for observations, `src/task/` for admission |
| Call T3 orchestration or decode its receipts | `src/t3/` |
| Add a configuration option | `src/config/` |
| Add a workflow dependency | The caller's release directory under `workflows/v<N>/` |

Mirror source paths when placing tests.

- [Repository quality checks](code-quality.md)
- [Install and update i247](install-and-update.md)
- [How the launcher verifies builds](adr/active/compiled-launcher-with-revision-bound-build-freshness.md)
