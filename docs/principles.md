# Изделие 247 (*Izdeliye 247*, "Product No. 247") principles

Изделие 247 complements T3 Code with an established work protocol.
Work configuration lives as code in validated project, role and profile config.
Agent routing and work transitions use commands rather than improvised prose.
Commands enforce formats, ownership and transitions so agents behave consistently
and deterministically at those boundaries. Agents do not invent metadata formats.
T3 owns conversations, execution and schedules; the harness does not replace it.

## Non-negotiable requirements

- Every finished change passes `make check`: 100% statements, branches, functions
  and lines coverage. Never lower thresholds or hide code from the gates.
- JSCPD reports zero duplicates; dead-code analysis reports zero findings.
- Required CI is green for the exact PR head SHA.
- Independent review and independent product acceptance precede delivery.
- One writer owns an issue's managed state at a time. Keep one writer per
  conflicting checkout, file set and PR body; release before reassignment.
- Persist state before side effects and retry uncertain publications explicitly.
  External operations are not guaranteed to execute exactly once.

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

**Owner (human):** defines product intent, approves scope and delegates authority.
The owner remains separate from the supervising agent and can intervene directly.

**Supervisor (supervising agent):** the owner's window to the agent team in any
topology. Oversees the factory, discusses product/technical questions with the
owner, makes scope and priority decisions within delegated authority, files tasks
and findings, curates ADRs and relays owner decisions to the coordinator.
The supervisor does not merge PRs, launch specialists past the coordinator or do
routine coordinator work. Routine work belongs to the coordinator and specialists;
the supervisor never fabricates their evidence. GitHub issues and explicit manual
reconciliation define approved work.

## Inspiration and working references

The [DeepSeek Harness post](https://x.com/deepseekharness/status/2116857257245987236)
is an inspiration reference, not an executable specification.

See the [worker protocol](worker-protocol.md), [write commands](task-verbs.md),
[architecture](architecture.md) and [agent rules](../AGENTS.md).
