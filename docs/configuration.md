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
current decisions and referenced evidence remain protected. If protected state
alone cannot fit, publication refuses with exit 2 before any GitHub mutation.
Read-only ownership and concurrency preflights remain necessary.

Compact commands resolve identity through their assignment and candidate through
the publication receipt. Unfinished commands retain their recovery instruction;
completed commands retain their start, end, exit and alias without the redundant
recovery text. Readers accept earlier full receipts; the next supported publisher
compacts and bounds them before writing. Historical issue bodies around 71 KB
can therefore be repaired by a normal next command without a manual body edit.
