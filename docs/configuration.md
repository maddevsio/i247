# Metadata publication budget

The per-project key githubReadiness.metadataBudgetBytes sets the target for the
entire serialized issue body, including requirements and execution projections.
The fallback comes from the owning budget constant:

<!-- defaults:start projects.*.githubReadiness.metadataBudgetBytes -->
- `projects.*.githubReadiness.metadataBudgetBytes`: `60000`
<!-- defaults:end -->

The supported range is 1 through 61440 bytes, leaving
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
exceeds the soft target, publication emits a notice and proceeds. The 65536-byte
hard cap still refuses with exit 2 before any GitHub mutation.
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

See the [configuration schema](../src/config/config.ts)
for fields, local bounds and an executable configuration example.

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

## Configuration owners

Use `i247 config reference` for schema keys, types, defaults and operational flags,
`i247 config show` for effective operational values, and the
[commented example](../examples/factory.yaml) for installation structure. The [operating-policy ADR](adr/active/operating-policy-and-protocol.md)
records the invariant boundary and deferred migration areas under #174.

# Task priorities

See [priority ranking and switches](task-verbs.md) for the current behavior and
the [schema](../src/config/config.ts) for accepted configuration.

## Generated schema defaults

Refresh these values with `make docs-refresh`; `make check` verifies the block.
Values describe schema defaults, rather than installation-specific policy.

<!-- defaults:start * -->
- `policy`: `{"ciWaitInitialMs":15000,"ciWaitMaxMs":60000,"ciWaitTimeoutMs":1800000,"capacityReuseMs":60000,"capacityFreshMs":300000,"capacityHistoryMs":3600000,"taskReadyLabel":"ready","taskWaitingLabel":"waiting","taskBacklogLabel":"backlog","decisionNotesCharacters":16000,"taskInputBytes":60000}`
- `policy.capacityFreshMs`: `300000`
- `policy.capacityHistoryMs`: `3600000`
- `policy.capacityReuseMs`: `60000`
- `policy.ciWaitInitialMs`: `15000`
- `policy.ciWaitMaxMs`: `60000`
- `policy.ciWaitTimeoutMs`: `1800000`
- `policy.decisionNotesCharacters`: `16000`
- `policy.taskBacklogLabel`: `"backlog"`
- `policy.taskInputBytes`: `60000`
- `policy.taskReadyLabel`: `"ready"`
- `policy.taskWaitingLabel`: `"waiting"`
- `projects.*.capacity`: `{}`
- `projects.*.capacity.github`: `{}`
- `projects.*.capacity.github.graphqlReserve`: `1500`
- `projects.*.capacity.github.reserve`: `1500`
- `projects.*.capacity.throttle.github`: `{}`
- `projects.*.capacity.throttle.github.core.thresholds[].strategy`: `"notify"`
- `projects.*.capacity.throttle.github.graphql.thresholds[].strategy`: `"notify"`
- `projects.*.capacity.throttle.providers`: `{}`
- `projects.*.capacity.throttle.providers.*.spendCredits`: `false`
- `projects.*.capacity.throttle.providers.*.windows[].thresholds[].strategy`: `"notify"`
- `projects.*.ci`: `{}`
- `projects.*.ci.localCheck`: `"full"`
- `projects.*.ci.precedence`: `"always"`
- `projects.*.ci.runners`: `1`
- `projects.*.ci.staleQueuedMinutes`: `60`
- `projects.*.decisions`: `"docs/adr"`
- `projects.*.delivery.freshness`: `"merge-result"`
- `projects.*.deliveryQueue`: `{}`
- `projects.*.deliveryQueue.ciPollIntervalMs`: `60000`
- `projects.*.deliveryQueue.ciWaitTimeoutMs`: `1800000`
- `projects.*.deliveryQueue.commitAuthorEmail`: `"factory@i247.invalid"`
- `projects.*.deliveryQueue.commitAuthorName`: `"Project 24-7 factory"`
- `projects.*.deliveryQueue.gitTimeoutMs`: `30000`
- `projects.*.deliveryQueue.stateDirectory`: `".state/delivery-queue"`
- `projects.*.findingClasses`: `["race","stall","status-lie","contract","env","process","safety"]`
- `projects.*.githubReadiness.decisions.*.carryOverOnBaseMerge`: `true`
- `projects.*.githubReadiness.decisions.*.guidance`: `"code-review"`
- `projects.*.githubReadiness.decisions.*.humanHandoff`: `false`
- `projects.*.githubReadiness.decisions.*.kind`: `"agent"`
- `projects.*.githubReadiness.decisions.*.marker`: `"Review"`
- `projects.*.githubReadiness.decisions.*.required`: `"any"`
- `projects.*.githubReadiness.decisions.*.verdicts`: `{"positive":"approve","negative":"changes"}`
- `projects.*.githubReadiness.decisions.*.verdicts.negative`: `"changes"`
- `projects.*.githubReadiness.decisions.*.verdicts.positive`: `"approve"`
- `projects.*.githubReadiness.metadataBudgetBytes`: `60000`
- `projects.*.githubReadiness.taskDefaults.outcomes[].requiredForDelivery`: `true`
- `projects.*.githubReadiness.testFixture`: `false`
- `projects.*.language`: `"en"`
- `projects.*.policy`: `{"ciWaitInitialMs":15000,"ciWaitMaxMs":60000,"ciWaitTimeoutMs":1800000,"capacityReuseMs":60000,"capacityFreshMs":300000,"capacityHistoryMs":3600000,"taskReadyLabel":"ready","taskWaitingLabel":"waiting","taskBacklogLabel":"backlog","decisionNotesCharacters":16000,"taskInputBytes":60000}`
- `projects.*.policy.capacityFreshMs`: `300000`
- `projects.*.policy.capacityHistoryMs`: `3600000`
- `projects.*.policy.capacityReuseMs`: `60000`
- `projects.*.policy.ciWaitInitialMs`: `15000`
- `projects.*.policy.ciWaitMaxMs`: `60000`
- `projects.*.policy.ciWaitTimeoutMs`: `1800000`
- `projects.*.policy.decisionNotesCharacters`: `16000`
- `projects.*.policy.taskBacklogLabel`: `"backlog"`
- `projects.*.policy.taskInputBytes`: `60000`
- `projects.*.policy.taskReadyLabel`: `"ready"`
- `projects.*.policy.taskWaitingLabel`: `"waiting"`
- `projects.*.priorities`: `[{"name":"critical","rank":100,"urgentMessages":true,"blocksOtherDeliveries":true,"ciPrecedence":true,"useCapacityReserve":true},{"name":"high","rank":80},{"name":"medium","rank":50},{"name":"low","rank":20}]`
- `projects.*.scheduling.senderTag`: `"[i247 scheduler]"`
- `projects.*.sensors.*.audience`: `[]`
- `projects.*.sensors.*.enabled`: `true`
- `projects.*.sensors.*.thresholds`: `[]`
- `projects.*.sinking.ageHours`: `6`
- `projects.*.sinking.externalReturns`: `3`
- `projects.*.sinking.ownReturns`: `3`
- `projects.*.workflow.stages.*.criteria`: `[]`
- `projects.*.workflow.stages.*.terminal`: `false`
- `projects.*.workflow.stages.*.transitions`: `[]`
<!-- defaults:end -->

## Documentation checks

`make docs` checks README, AGENTS, the top-level Markdown guides in docs, and
YAML files in examples. The always-run organisation gate invokes it in local
quick checks, full checks and selective CI. Diagnostics name file and line.

YAML fences are config examples. For a fragment, annotate its insertion path
in the fence info, for example `yaml config=projects.example`. Fragments overlay
`examples/factory.yaml` and pass through the production config schema; standalone
example files must satisfy the complete schema. These checks do not access the
network or require the illustrative project's filesystem paths to exist.

Shell fences contain runnable commands: verbs, flags and required fields are
checked against the production catalog. Inline commands may describe partial syntax; their vocabulary is checked.
Complete inline invocations with a project selector also validate required fields;
ellipses, optional brackets and alternative values explicitly denote syntax references. Continue long shell commands with a backslash. Relative Markdown links
must resolve on disk, including Markdown heading anchors; external URLs are not fetched.

Startup selectors such as `--config` may precede the i247 verb. Every invocation
in a shell chain is checked; quoted separators stay inside arguments and shell
comments are ignored. GNU Make option operands are consumed before validating
its target names. Reference-style Markdown links (full, collapsed and shortcut)
use normalized labels; their definitions, destinations and missing explicit
references are checked with file and line diagnostics. Code spans and fences
are excluded from Markdown link interpretation.

## Process entry and human contact

Optional `projects.<project>.workflow.entry` names configured `roles` that
start the process and a descriptive `method` (for example task-new followed by
the coordinator's board pickup). Its optional `startsWith` maps task-type names
to existing stage IDs as guidance. It does not replace `workflow.initial` or
add an admission gate.

Each role may set `human: none|inform|ask`. Omission means `none`: no human
contact. `inform` permits notification without waiting; `ask` permits questions
and waiting for an answer. Notification/ask tooling must refuse `none`, and
asking requires `ask`. Integrations use `resolveHumanContact(config, roleId)`
from `src/config/human-contact.ts` with the trusted caller's role.
Briefings show the configured entry and resolved contact mode in JSON and text,
including independent decision briefings.
