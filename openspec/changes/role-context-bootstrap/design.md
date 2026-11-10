# Design

## Decisions

Compose policy from stable code and configured capabilities rather than role
names. Include the role's process stages, transitions and evidence requirements,
profile, tools and project context pointers. Emit versioned JSON bounded to
16384 UTF-8 bytes; fail without partial output if oversized. Do not concatenate
a Markdown library or read project document contents at startup.

The standard command needs no task prompt. Additional task input is optional
and cannot override policy. This version has no TASK/ASSIGNMENT selectors;
actual task operations require explicit existing references in the handoff.
Read-only guidance opens no SQLite store and grants no role or claim. MCP startup
remains the trusted immutable identity boundary.

Use separate JSCPD clone and dead-code configurations. Start dead-code analysis
at repository root so import resolution sees the complete authored graph;
include tests, entry exports and all categories at the standard confidence
floor. Use exit-code and fail-on-empty flags with permanent negative probes.

## Risks / Trade-offs

A large configured role/project fails the bounded output contract instead of
silently truncating policy. Guidance is not an OS sandbox. Static dead-code
analysis is confidence-based; its normal limits are not runtime guarantees.
Native agents may use the standard bootstrap while coordination remains manual.

## Coordinator instruction policy

Select the coordinator by `topology.coordinator`, never a reserved role name.
Only its startup receives the coordinator policy: arrange one owned T3 schedule
wakeup; reconcile SQLite production on ticks or agent replies/completion;
advance ready configured transitions and launch specialists through native T3
conversation tools with short directions and reproducible context-get commands.
Handle user intervention and never implement, analyse the domain or review work.

Persist/reuse the schedule ID with its owning coordinator thread/session in
durable operator coordination context. Resume inspects and reuses it rather than
creating another. Explicit pause/stop/completion permits owned cleanup. Creation
is registration, not delivery/receipt evidence. Native completion events remain
the source of agent completion; ticks never authorize delegate task_status polling.
SQLite is production truth. This iteration adds policy only, no real schedule,
runtime scheduler state, automatic API adapter or agent-start command.

The accepted Fleet salvage records sources and gaps. Only the user's narrow
coordinator override enters current bootstrap policy; its unsupported overlay
and other future integrations remain proposals.

## Detection parity follow-up

Keep the existing authored scope and 5/50 clone floors while enabling canonical
runbooks detector settings: consistent identifiers, normalized literals, weak
comments, 3-line gaps and 0.85 AST similarity with 20 nodes. Preserve all five
dead-code categories, test and entry-export inclusion, zero thresholds and
empty-scan rejection. AI and JSON reports go to separate gitignored build
directories without filtering findings. Do not import runbooks exclusions,
framework readers or exception registries. Permanent isolated probes cover
each detector and all dead-code categories with actual configured gate flags.
