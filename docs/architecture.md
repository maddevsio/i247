# Architecture

```mermaid
flowchart LR
    Owner["People · product direction and authority"] --> T3["T3 Code · role threads, worktrees and wake-ups"]
    T3 -->|"Roles call CLI and read results"| I["i247 · project configuration, plugins, sensors and CLI"]
    I -->|"Observe and publish"| G["GitHub · issues, PRs, Actions and merges"]
    I -->|"Record local state"| S["Installation · bindings, STOP and recovery"]
    I -->|"Observe threads and send configured digests"| T3
```

i247 provides the portable configuration, plugins, sensors and CLI tools that
work with T3 Code to run a 24/7 agent factory. T3 Code hosts the role threads.
Each role reads its i247 briefing and uses the configured task stages and
observed status to decide its next action within its authority. The coordinator
advances the task and delegates specialists from its own thread.
[Principles and roles](principles.md) · [T3 Code responsibilities](adr/active/complement-t3-code.md)

## One task from READY to delivery

```mermaid
flowchart TD
    Ready["Approved issue is READY"] --> Assign["Coordinator checks admission and assigns the bound worker"]
    Assign --> Implement["Implementer starts in a worker branch and runs the local gate"]
    Implement --> Candidate["Push PR and publish the result for its head SHA"]
    Candidate --> Review["Independent review and product acceptance when configured"]
    Candidate --> CI["Hosted CI for the exact candidate"]
    Review -->|Changes requested| Implement
    CI -->|Candidate needs a fix| Implement
    Review -->|Required decisions pass| Delivery["Coordinator checks delivery eligibility"]
    CI -->|Required checks pass| Delivery
    Delivery -->|New base with merge-result freshness and clean merge| Refresh["Check CI for a new merge result"]
    Refresh -->|Green on current base| Delivery
    Refresh -->|Candidate needs a fix| Implement
    Delivery -->|Conflict or required head update| Implement
    Delivery -->|Current evidence and guarded merge| Done["Verify merge and issue closure, then record delivery"]
```

READY is an admission signal. The coordinator checks approved scope,
dependencies, active owners, conflicting resources and available capacity.
Projects can require the latest READY event to come from a trusted approver.
[Trusted READY intake](configuration.md#trusted-ready-intake)
For a delegate role, the coordinator launches the specialist in T3 and
registers the actual parent, child and task placement. The assigned implementer
records the start from a feature worktree. Each independent decision comes from
its assigned decision owner. The configured stage prerequisites determine
whether review may start on publication or must wait for green CI. Product
acceptance has its own decision when the project requires it.
[Coordinator entry](coordinator-entry.md) · [Worker protocol](worker-protocol.md) ·
[Stage and decision configuration](../examples/config/README.md)

The CLI binds writes to trusted role and session selectors and checks
operation permissions, assignment scope and the current work cycle.
The coordinator keeps one writer per conflicting checkout, file set or PR
body and releases ownership before reassigning. Checkout-bound verbs verify
the worker's linked worktree. Publication checks the relevant issue state and
verifies the write by reading it back.
[Task commands](task-verbs.md) · [Owned evidence and recovery](adr/active/owned-exact-revision-evidence.md)

| Changed fact | Effect on the task |
| --- | --- |
| Requirements | The approved text lives in the issue. If its digest changes, the assigned owner reconciles the updated scope before starting or submitting work. Evidence retains its original digest. [Requirements edits](interfaces.md#editing-task-requirements) |
| PR head | Publish the new result and obtain CI and decisions for the new candidate. A project can explicitly allow decision carry-over for a verified clean base-only merge. The policy for this repository requires a fresh review. [Worker protocol](worker-protocol.md) |
| Base with `merge-result` freshness | If the head and requirements stay current, retain head-bound results and decisions. Delivery needs green CI for the tested merge result against the live base. [Merge-result freshness](adr/active/validate-delivery-freshness-on-the-merge-result.md) |
| Base with `head-contains-base` freshness, or a merge conflict | Direct delivery sends the branch update back to the implementer. The configured queue can prepare a clean base merge and reevaluate evidence. Conflicts go to the implementer. [Guarded delivery](task-verbs.md) |

## Who owns each fact

| Owner | Responsibilities and source of truth | Where to look |
| --- | --- | --- |
| Human owner and supervisor | The human sets direction and delegates authority. The supervisor resolves scope and priority within that delegation. Approved requirements belong in the GitHub issue. | [Roles](principles.md#roles) |
| Coordinator and specialists | The coordinator assigns and routes work and performs authorized delivery. Specialists publish their own results and independent decisions. T3 holds execution, conversations and actual thread identities. | [Coordinator entry](coordinator-entry.md) · [Worker protocol](worker-protocol.md) |
| i247 | The selected configuration defines desired roles, permissions, stages, CI and schedules. The CLI validates transitions and publishes evidence. Sensors provide bounded observations and report missing facts as unknown. | [Configuration](configuration.md) · [CLI reference](interfaces.md) |
| GitHub | Issue descriptions hold requirements. The task protocol records assignments, accepted requirements identity, submissions, decisions and delivery verification in managed issue metadata or publisher comments on converted issues. PR refs and Actions supply head, base, tested commit and check evidence. GitHub records the merge and issue closure. | [Issue protocol](issue-protocol-comments.md) · [Exact-candidate CI](adr/active/exact-candidate-ci.md) |
| Installation-local state | The installation records role bindings, STOP, schedule receipts and pending obligations. The observed T3 and GitHub records supply external execution and publication facts. | [Installation state](operational-config.md) · [Schedules](external-schedules.md) |

## Operate and recover

- **Configure and inspect.** One selected project file describes the installation.
  Use `i247 config reference` for supported settings and `i247 config show` for
  effective operational values. Follow the bootstrap route for provider profiles,
  GitHub permissions and a trusted CLI. [Onboarding](onboarding.md) ·
  [Verified runtime](harness-runtime.md)
- **Schedule observations.** T3 schedules wake existing role threads. The
  foreground i247 scheduler runs configured sensor passes and sends digests.
  Inspect observed backend receipts before changing an existing schedule.
  [Schedules](external-schedules.md)
- **Stop and resume.** Installation STOP holds new admissions and ordinary sensor
  dispatch. On owner-authorized resume, read the installed state, task status and
  pending obligations before selecting the next action. [Installation state](operational-config.md) ·
  [Coordinator entry](coordinator-entry.md)
- **Recover a write.** i247 retains intent and receipts so an operator can inspect
  actual GitHub or T3 state when a reply is lost. Retry the same task command
  explicitly. For an uncertain merge, verify the PR and issue before concluding
  delivery. [In-flight receipts](interfaces.md#in-flight-command-receipts) ·
  [Task commands](task-verbs.md)

## Find the implementation

| Area | Owning source |
| --- | --- |
| Project configuration and CLI registration | [`src/config/`](../src/config) · [`src/commands/`](../src/commands) |
| Task and publication rules | [`src/task/`](../src/task) · [`src/publication/`](../src/publication) |
| T3 transport and sensors | [`src/t3/`](../src/t3) · [`src/sensors/`](../src/sensors) |
| Runtime installation and verification | [`src/runtime/`](../src/runtime) · [Verification guide](verification.md) |

See the [architecture decision catalog](adr/README.md) for the decisions behind
these boundaries and the [repository quality guide](code-quality.md) for checks.
