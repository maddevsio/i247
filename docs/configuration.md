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

See the generated [configuration schema and defaults](reference/configuration.md)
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

The generated [configuration reference](reference/configuration.md) owns field,
default and example inventories. Use the [implementation import index](reference/implementation.md)
for source relationships. The [operating-policy ADR](adr/active/0023-operating-policy-and-protocol.md)
records the invariant boundary and deferred migration areas under #174.

# Task priorities

See [priority ranking and switches](task-verbs.md) for the current behavior and
the [generated schema](reference/configuration.md) for accepted configuration.
