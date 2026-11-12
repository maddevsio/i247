# Metadata publication budget

The per-project key githubReadiness.metadataBudgetBytes sets the target for the
entire serialized issue body, including requirements and execution projections.
The default is 60000 bytes. The supported range is 1 through 61440 bytes, leaving
at least 4096 bytes below the fixed 65536-byte platform boundary. This target is
operating policy; the platform boundary is a protocol constant. Further policy
inventory and migration are tracked in #174.

Every managed issue publisher applies count limits, compacts command receipts,
and then removes the oldest eligible history entries until the projected body
fits the target. Pending publications, unfinished commands, current assignments,
decisions on observed current heads, selected carry-over facts including the latest
supersession marker that blocks older approvals, and referenced evidence remain
protected. The effective decision behind a revoked or ineligible latest marker
is protected too, including failed decisions, so pruning cannot revive approval.
Active assignment membership alone does not protect
decisions on superseded heads or the completed requests they reference. If protected state
alone cannot fit, publication refuses with exit 2 before any GitHub mutation.
The refusal lists the three largest protected fields and their byte sizes,
including visibleBody when the issue text outside metadata dominates.
Read-only ownership and concurrency preflights remain necessary.

Compact commands resolve identity through their assignment and candidate through
the publication receipt. Unfinished commands retain their recovery instruction;
completed commands retain their start, end, exit and alias without the redundant
recovery text. Readers accept earlier full receipts; the next supported publisher
compacts and bounds them before writing. Historical issue bodies around 71 KB
can therefore be repaired by a normal next command without a manual body edit.

# Operating policy (first slice, #174)

`policy:` accepts the keys below at factory level and under each project. Resolution
is built-in defaults, then factory values, then that project's explicitly supplied
keys. Omitted project keys inherit factory values. Unknown keys, nonpositive or
unsafe integers, case-insensitively equal task labels, and an initial CI interval above its cap are
rejected before commands run. Durations cannot exceed the Node timer maximum
(2147483647 ms). Labels are nonempty, trimmed, at most 50 characters, and cannot
contain commas or line breaks.
`briefing` (text and JSON, including decision roles) lists effective non-default
values. Durations are milliseconds, NOTES limits count raw JavaScript string
characters before trimming, and task input limits count UTF-8 bytes.

```yaml
policy:
  ciWaitInitialMs: 15000
  ciWaitMaxMs: 60000
  ciWaitTimeoutMs: 1800000
  capacityReuseMs: 60000
  capacityFreshMs: 300000
  capacityHistoryMs: 3600000
  taskReadyLabel: ready
  taskWaitingLabel: waiting
  taskBacklogLabel: backlog
  decisionNotesCharacters: 16000
  taskInputBytes: 60000
projects:
  example:
    # Existing project fields omitted here.
    policy:
      ciWaitTimeoutMs: 900000
```

Capacity without `PROJECT` uses factory policy and retains its factory-wide quota
observation and conservative GitHub reserve. Optional `PROJECT` selects that
project's timing policy without changing provider/account identity or inventing
model capacity. Successful external snapshots are shared by source identity;
each read applies its selected reuse/freshness limits. Native failure fallback
uses the selected history age and never treats last-known quota as available.
Queue-specific polling remains governed by existing `deliveryQueue` settings.
Input policy never relaxes GitHub's serialized-body boundary or metadata budget.

The clean-primary writer guard asks GitHub for the checkout repository's default
branch (`gh repo view --json defaultBranchRef`) and requires the local default
branch at its `origin/<default>` revision. Missing
repository facts fail closed. PR ancestry uses the observed PR base, which may
intentionally differ from the default branch. Briefing describes this rule without
adding a network request. No installation assumes the default is `main`.

## Inventory and migration owners

Implemented keys and existing configuration owners are listed below. The
[operating policy ADR](adr/active/0023-operating-policy-and-protocol.md)
records the invariant boundary and deferred migration areas under
[#174](https://github.com/maddevsio/project-24-7/issues/174).

| Policy and source owner | Today's default | Config key | Slice / owner |
| --- | --- | --- | --- |
| CI polling, `ci-wait.ts` | 15 s initial, double to 60 s cap, 30 min deadline | `policy.ciWaitInitialMs`, `ciWaitMaxMs`, `ciWaitTimeoutMs` | #174 CI wait |
| External capacity reuse and freshness, `capacity.ts` | 60 s reuse, 5 min freshness | `policy.capacityReuseMs`, `capacityFreshMs` | #174 capacity |
| Successful quota fallback, `capacity-history.ts`, `capacity-native.ts`, provider collectors | 1 h inclusive | `policy.capacityHistoryMs` | #174 capacity |
| Creation/edit labels, dependency promotion, assignment/status admission and board | `ready`, `waiting`, `backlog` | `policy.taskReadyLabel`, `taskWaitingLabel`, `taskBacklogLabel` | #174 task lifecycle |
| Decision input, `decision-notes.ts`, `task-verbs.ts`, `github-update.ts`, briefing | 16000 characters | `policy.decisionNotesCharacters` | #174 decisions |
| Task sections, `task-template.ts`, creation/edit | 60000 UTF-8 bytes | `policy.taskInputBytes` | #174 task inputs |
| Default branch, `writer-release.ts`; PR base guidance | GitHub repository default / observed PR base | Repository fact, no policy override | #174 repository |

| Already configured policy / source owner | Default | Existing key / task owner |
| --- | --- | --- |
| GitHub reserve, `capacity.ts`, assignment | 1500; factory config overrides 1000 | `projects.*.capacity.github.reserve`, #149 |
| Task priorities, `task-priority.ts` | high, medium, low | `projects.*.priorities`, #164 |
| Delivery queue priorities, `deliver-queue.ts` | urgent, high, medium, low | `deliveryQueue.priorityLabels`, #164 |
| Queue state, Git timeout and CI wait, `queue-merge.ts`, `queue-ci.ts` | `.state/delivery-queue`, 30 s, 60 s, 30 min | `deliveryQueue.stateDirectory`, `gitTimeoutMs`, `ciPollIntervalMs`, `ciWaitTimeoutMs` |
| Queue commit identity | Project 24-7 factory / factory@project-24-7.invalid | `deliveryQueue.commitAuthorName`, `commitAuthorEmail` |
| Metadata publication target, `body-budget.ts` | 60000 bytes, permitted through 61440 | `githubReadiness.metadataBudgetBytes`, #158 |
| Progress deadline, `advisory.ts` | unknown unless configured | `githubReadiness.progressLimitMs` |
| Verification target/timeout, `verification.ts` | supplied by project | `verification.*.target`, `timeoutMs` |
| CI repository, workflow, jobs and checks | supplied by project | `githubReadiness.ciSource`, `requiredChecks`; runner policy #173 |
| PR state labels, `pr-state-label.ts` | optional six-state mapping | `githubReadiness.stateLabels` |
| Task criteria, scope and decisions | configured criteria, any agent approval, carry-over enabled | `taskDefaults`, `decisions`, `decisionRoles`; #141 finding labels |
| Locale and operating rules | en, optional rules | `language`, `operatingRules`, role/profile configuration |
| External capacity source | builtin when absent | `capacitySource.command`, `cwd`, `cacheFile` |

# Task priorities

`projects.<id>.priorities` is an ordered, nonempty list of unique names (lowercase
identifiers), defaulting to `[high, medium, low]`. Each maps to the existing
`priority:<name>` GitHub label. The first entry is the default for `task-new`;
pass `PRIORITY=<name>` to select another. `task-edit PRIORITY=<name>` replaces
all priority labels with exactly the selected label, preserving unrelated labels.
Omitting PRIORITY on edit preserves existing priority labels. Unknown values
refuse before any write; `DRY_RUN=1` previews without writing.

Board and coordinator briefing show ready tasks in configured priority order,
then satisfied dependencies before blocked/unknown dependencies, then oldest
issue number first. Missing or unrecognized priority labels show as
`unprioritized` after configured priorities. Multiple legacy labels resolve to
the first configured match until explicitly edited. Non-ready rows retain their
existing positions. Delivery queue priorities remain separately configured.
