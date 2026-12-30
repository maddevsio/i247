# Architecture

```mermaid
flowchart LR
    Owner["People · product direction and authority"] --> ADE["Selected ADE · sessions, placement, execution, messaging and wake-ups"]
    ADE -->|"Roles call CLI and read results"| I["i247 · project configuration, roles, workflows, dynamic rules, sensors, plugins and CLI"]
    I -->|"Observe and publish"| G["GitHub · issues, PRs, Actions and merges"]
    I -->|"Record local state"| S["Installation · assignments, evidence bindings, STOP and recovery"]
    I -->|"Observe sessions and request supported operations"| ADE
```

i247 supplies project configuration, roles, workflows, dynamic rules, sensors,
plugins and transition checks. The selected ADE supplies sessions, placement,
execution, messaging and wake-ups. Each role reads its i247 briefing and uses
the configured task stages and observed status to act within its authority.
[Principles and roles](principles.md) · [ADE responsibilities](adr/active/support-multiple-ade-backends.md)

## One task from READY to delivery

```mermaid
flowchart TD
    Ready["Approved issue is READY"] --> Assign["Coordinator checks admission and assigns the bound worker"]
    Assign --> Implement["Implementer starts in a worker branch and runs the local gate"]
    Implement --> Candidate["Push PR and publish the result for its head SHA"]
    Candidate -->|If the result satisfies review prerequisites| Review["Assigned independent review"]
    Candidate --> CI["Hosted CI for the exact candidate"]
    CI -->|If green CI is a review prerequisite| Review
    Review -->|Changes requested| Implement
    CI -->|Candidate needs a fix| Implement
    Review -->|Approved, acceptance required| Accept["Assigned product acceptance after its prerequisites pass"]
    Review -->|Approved, review is the last required decision| Delivery["Coordinator joins green CI and all required decisions"]
    Accept -->|Approved| Delivery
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
acceptance has its own assignment and decision when configured. In the batch
example, the review must pass before the coordinator assigns the acceptor.
[Coordinator entry](coordinator-entry.md) · [Worker protocol](worker-protocol.md) ·
[Stage and decision configuration](../examples/config/README.md)

The CLI binds writes to trusted role and session selectors and checks
operation permissions, assignment scope and the current work cycle.
The coordinator keeps one writer per conflicting checkout, file set or PR
body and releases ownership before reassigning. Checkout-bound verbs verify
the worker's linked worktree. Task commands compare the current issue
requirements before saving task facts. The installation checks the task version
and serializes cooperating writers for the same repository and issue.
Publication observes the external effect to confirm the write.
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
| Coordinator and specialists | The coordinator assigns and routes work and performs authorized delivery. Specialists publish their own results and independent decisions. | [Coordinator entry](coordinator-entry.md) · [Worker protocol](worker-protocol.md) |
| Selected ADE | Sessions, placement, execution, messaging and wake-ups. Existing T3 bindings identify T3 destinations. | [ADE responsibilities](adr/active/support-multiple-ade-backends.md) |
| i247 | The selected configuration defines desired roles, permissions, stages, CI and schedules. i247 supplies dynamic rules, sensors and plugins. The CLI validates transitions and publishes evidence. Sensors provide bounded observations and report missing facts as unknown. | [Configuration](configuration.md) · [CLI reference](interfaces.md) |
| GitHub | Issue descriptions hold current requirements, with labels and native fields for admission. The issue timeline shows confirmed events. PRs hold changes and evidence, including independent decision text. PR refs and Actions supply revision and check evidence. GitHub records merge and issue closure. | [Issue events](issue-protocol-comments.md) · [Exact-candidate CI](adr/active/exact-candidate-ci.md) |
| Installation-local state | The installation retains active assignments and execution, the accepted requirements digest, and the exact candidate and decision bindings. It also keeps verified delivery facts, pending command receipts, STOP, role bindings and schedule receipts. | [Installation state](operational-config.md) · [Schedules](external-schedules.md) |

## Operate and recover

- **Configure and inspect.** One selected project file describes the installation.
  Use `i247 config reference` for supported settings and `i247 config show` for
  effective operational values. Follow the bootstrap route for provider profiles,
  GitHub permissions and a trusted CLI. [Onboarding](onboarding.md) ·
  [Verified runtime](runtime.md)
- **Schedule observations.** T3 schedules wake existing role threads. The
  foreground i247 scheduler runs configured sensor passes and sends digests.
  Inspect observed backend receipts before changing an existing schedule.
  [Schedules](external-schedules.md)
- **Stop and resume.** Installation STOP holds new admissions and ordinary sensor
  dispatch. On owner-authorized resume, read the installed state, task status and
  pending obligations before selecting the next action. [Installation state](operational-config.md) ·
  [Coordinator entry](coordinator-entry.md)
- **Recover a write.** i247 retains intent and receipts so an operator can inspect
  actual GitHub or T3 state when a reply is lost. Follow the owning command's
  explicit retry guidance. After uncertain issue creation, retry can finish
  when the original response confirmed the new issue number. After an
  uncertain merge, verify the PR and issue before concluding
  delivery. [In-flight receipts](interfaces.md#in-flight-command-receipts) ·
  [Task commands](task-verbs.md)

## Find the implementation

| Area | Owning source |
| --- | --- |
| Project configuration and CLI registration | [`src/config/`](../src/config) · [`src/commands/`](../src/commands) |
| Task and publication rules | [`src/task/`](../src/task) · [`src/publication/`](../src/publication) |
| T3 and Orca host adapters, including native timers | [`src/ade/t3/`](../src/ade/t3) · [`src/ade/orca/`](../src/ade/orca) |
| Shared scheduling and sensors | [`src/schedules/`](../src/schedules) · [`src/sensors/`](../src/sensors) |
| Runtime installation and verification | [`src/runtime/`](../src/runtime) · [Verification guide](verification.md) |

See the [architecture decision catalog](adr/README.md) for the decisions behind
these boundaries and the [repository quality guide](code-quality.md) for checks.

## ADE profile evidence

Configuration expresses the desired provider selector, model and optional settings.
The shared functions in `src/ade/profile.ts` resolve accounts within one ADE and
environment, encode explicit settings using the adapter's model-specific capability
data, and compare the requested values with effective observations. An instance ID,
its driver, its quota product and its sign-in evidence are separate facts. Scope
inventory queries to the target environment. A unique alias requires a complete
inventory, and a previously bound instance requires reconciliation before it can
change.

Host adapters own transport, wire decoding and normalization. For example, T3
portable schedules use the existing bound thread projection for exact instance,
model and mapped settings. Both pre-write and post-write inspection use the same
comparison in the existing reconciler. T3 retains ownership of destination and
timer identity, and the existing admission checks determine whether a write may
proceed. An absent option stays unknown, and an observed low effort disagrees with
a request for medium effort. Neither proves authentication, quota or placement.

For standalone migration, adapt the native chat's effective profile and verify the
existing workspace and thread binding. For delegated migration, adapt the launch
inventory and effective child projection, retaining the existing parent and worktree
checks. Orca owns its supported option mappings and default service-tier
normalization. Each caller uses comparison evidence for its current operation.
