# CLI contracts

`make help` lists supported command metadata. `make context-get ROLE=id PROJECT=id`
returns bounded versioned JSON with commands, required inputs, role/profile,
project context pointers and scoped authority. It reads configuration without
claiming work. Unknown/inherited names and output above16384 UTF-8 bytes fail.

`make command-help COMMAND=task-update|task-decision ROLE=id PROJECT=id` derives
the JSON input schema from the same Zod schema execution uses. Read `make
task-status ISSUE=N FORMAT=json` for current canonical ownership, version,
requirements, cycle and next action before composing a mutation. Supply the actual
assigned T3 thread identity as SESSION; operation input cannot impersonate actors.

GitHub status and mutation commands use the existing managed BODY protocol.
Projections retain provenance and unknown facts. Mutation requires current role,
ownership, version, revision/cycle and requirements as applicable. Independent
review/acceptance belongs to its assigned actor. Pending publication has an
explicit same-request retry; API writes cannot guarantee transactional execution.
Rendering and publishing are separate commands. Missing hosted checks are not green.

See [verification](verification.md), [capacity](capacity.md),
[direct CI](direct-ci.md) and [coordinator entry](coordinator-entry.md).
There is no database selector, legacy tool-call runtime or MCP connection setup.
