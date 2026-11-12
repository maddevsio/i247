# Изделие 247 (*Izdeliye 247*, "Product No. 247") principles

The [ADR catalog](adr/README.md) records the factory's decisions:
[T3 and factory responsibilities](adr/active/0017-complement-t3-code.md),
[verification](adr/active/0001-one-verification-command.md),
[tool-enforced quality](adr/active/0013-tool-enforced-structure.md) and
[owned evidence and recovery](adr/active/0020-owned-exact-revision-evidence.md).
Operational quality and authority instructions remain in [AGENTS](../AGENTS.md).

## Roles

**Coordinator (Opus):** observes, assigns and advances approved work using the
configured coordinator profile. Routes specialists, respects ownership and uses
guarded delivery after evidence and independent decisions are complete.

**Implementer:** starts an owned assignment, implements its bounded scope,
validates the candidate and publishes a result tied to the current PR head.
The implementer cannot supply their own independent review or acceptance.

**Reviewer:** independently inspects the exact candidate and records findings
and the assigned review decision through the supported command.

**Acceptor:** performs product acceptance against every acceptance criterion,
using the exact candidate as a user, and records observations and a verdict.
A green quality gate alone does not establish product acceptance.

**Root / product owner:** defines product intent, approves scope and resolves
product decisions within delegated authority. GitHub issues and explicit manual
reconciliation define work; the root does not fabricate specialist evidence.

## Inspiration and working references

The [DeepSeek Harness post](https://x.com/deepseekharness/status/2116857257245987236)
is an inspiration reference, not an executable specification.

See the [worker protocol](worker-protocol.md), [write commands](task-verbs.md),
[architecture](architecture.md) and [agent rules](../AGENTS.md).
