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
