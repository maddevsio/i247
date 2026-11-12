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
