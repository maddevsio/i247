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

This inventory groups repeated literals by the function that owns their decision.
The keys in the first table are implemented by #174. Tables below distinguish
existing configuration, later operating-policy slices, and protocol constants.
Later entries are tracked under [#174](https://github.com/maddevsio/project-24-7/issues/174)
until separately scoped issues are assigned; they are **not implemented in this
slice**. References to other issues identify their separate owners, not additional
scope for #174.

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

| Later operating policy / owning files | Current literals / intended configuration area | Follow-up owner |
| --- | --- | --- |
| Metadata retention, `github-body.ts`, `github-history.ts`, `history-protection.ts` | 30 assignments/executions/decisions/requests/legacy refs, 8 requirements snapshots, 10 decision assignments; 20 evidence refs, 30 resources/scope/outcomes, 5 slices | #174 later retention slice; coordinate #158 |
| GitHub observation bounds, `pr-observation.ts`, `task-new.ts`, `ci.ts` | 100 records/page, 10 pages / 1000 records; full check observation required | #174 later transport policy |
| GitHub/process limits, `github-process.ts`, `pr-observation.ts`, `ci*.ts`, `pr-state-label.ts`, `verb-publication.ts`, checkout/delivery/decision Git operations | 30 s calls; 64 KiB, 1 MiB, 16 MiB buffers; 3 read attempts, 100/200 ms backoff | #174 later transport policy |
| Provider safety budgets, `capacity.ts`, `capacity-io.ts`, `capacity-codex.ts`, `capacity-opencode.ts`, `capacity-claude.ts`, `capacity-kimi.ts` | 10 s network/RPC, 30 s command; 64 KiB read/output (65537-byte probe), 8192-character token, 16384-byte credential, 1 s DB busy wait, 30 s expiry margin | #174 later capacity I/O policy |
| Bounded source/response shapes, `capacity-schema.ts`, provider collectors, `config.ts` | 8 windows, 16 structured limits, 32 pools/candidates/argv, 4 providers; 128-character RPC id | #174 later shape limits; provider enumeration remains protocol |
| Human output bounds, `output/text.ts`, `task-status.ts`, `verification.ts`, `check-execution.ts`, `ci-brief.ts`, `pr-status.ts`, `task-verbs.ts` | 300/140 text, 8192 stdout/stderr, 1024 errors, 1200 diagnostics, 1 MiB CI brief, 32768 prose bytes, 500-character decision summary | #174 later output policy |
| Runtime/check process limits, `harness-runtime.ts`, `check-execution.ts`, `ci-runner.ts`, `verification.ts` | 20 min process budget, 10 s verification Git, 16 MiB process buffers | #174 later execution policy |
| Coordinator cadence, `coordinator-policy.ts`, `command-receipt.ts` | 5 min native schedule guidance; 30 min stale-command diagnostic | #174 later coordinator policy; T3 owns scheduling |
| Config text bounds, `config.ts`, task creation | 300-character operating rules, 64-character language tags; title nonempty/single-line and at most 256 | #174 later validation policy (title is also platform constrained) |

## Constants retained and why

| Constant family / owning files | Values or structure | Reason retained |
| --- | --- | --- |
| GitHub platform body bound, `body-budget.ts`, `cli.ts`, body readers | 65536 bytes; 4096-byte metadata headroom | External platform boundary; operating budget is separately configured |
| Metadata/command protocol, `github-body.ts`, `github-update.ts`, `task-observation.ts`, command schemas | v1, 4096-character protocol text, exact state/action/verdict enums, managed markers, scope/AC identifiers | Stored wire contract and transition validation; limits on retained collection counts are listed as later policy above |
| Content integrity and ownership, metadata, checkout, queue, issue writer | SHA-256, 40-hex Git SHA, 64-hex digest, deterministic binding, exclusive file creation, 0700 directories / 0600 files, private-permission masks | Identity, integrity and confidentiality invariants, not tuning knobs |
| Provider wire semantics, `capacity-quota.ts`, `capacity-schema.ts`, collectors and I/O | 0–100 percentages, 1000% overage bound, 99 rounding cap below exhaustion, 300/10080-minute provider windows, 5259600-minute range, Unix timestamp maximum 253402300799, 2^53 numeric boundary | Normalization and provider/JavaScript representation; installation cannot redefine provider windows or numeric precision |
| Provider integration protocol, collectors | Fixed read-only URLs, credential locations/formats, OAuth API headers/versions, JSON-RPC ids and -32601 method error, 200/401/403/429 HTTP semantics, active DB credential selection | Required external contracts; no source integrations or routing changes in this slice |
| Timer representation, `policy.ts` | 2147483647 ms maximum | Node timer range; exceeding it causes a 1 ms delay rather than the requested wait |
| Units and display arithmetic, output and capacity | 1000 ms/s, 60 s/min, 1440 min/day, 3600/86400 seconds, date substrings, hexadecimal colors | Mathematical/representation constants |
| Task grammar, `task-template.ts`, `markdown-source.ts` | Four ordered sections, three header relationships, sequential AC-NN, localized names, no HTML comments, valid positive safe issue numbers | Validated task protocol, not operating policy |
| Git and publication semantics, delivery/checkouts/queue | Clean exact revision, two-parent merge, expected-head lease, pending-before-side-effect, explicit retry, fail-closed observations | Safety/ownership protocol; cannot be disabled by configuration |
| Quality gates, check execution/results | 100% four-way coverage, zero duplicates and dead code; typecheck/lint/test/build stages | Project invariants, not configurable thresholds |
| Advisory semantics, capacity/advisory/board | unknown remains unknown; known provider set, role capability names, no automatic execution | Product boundary, not model routing or scheduler policy |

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
