# Изделие 247 (*Izdeliye 247*, "Product No. 247") principles

The [Architecture decision catalog](adr/README.md) records the factory's decisions:
[T3 and factory responsibilities](adr/active/complement-t3-code.md),
[verification](adr/active/one-verification-command.md),
[tool-enforced quality](adr/active/tool-enforced-structure.md) and
[owned evidence and recovery](adr/active/owned-exact-revision-evidence.md).
Operational quality and authority instructions remain in [AGENTS](../AGENTS.md).

## Roles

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

Configured profiles, roles and permissions are in the commented
[configuration example](../examples/factory.yaml).
The [coordinator profile](adr/active/coordinator-profile.md) and
[supervisor decision](adr/active/supervisor-role.md) record accepted intent. Follow the
[coordinator entry](coordinator-entry.md) or [worker protocol](worker-protocol.md)
for the role's working route.


## Inspiration and working references

The [DeepSeek Harness post](https://x.com/deepseekharness/status/2116857257245987236)
is an inspiration reference, not an executable specification.

See the [worker protocol](worker-protocol.md), [write commands](task-verbs.md),
[architecture](architecture.md) and [agent rules](../AGENTS.md).

## Communication

The [canonical rule catalog](../src/bootstrap/communication-rules.json) owns communication
text and applicability (`all`, `coordinator`, `supervisor`). `i247 briefing`
selects the applicable rules for the caller; custom coordinator role names use
the configured topology. Read the briefing at startup and from tick prompts.
Do not copy rule text into documents, schedules or prompt templates.

`projects.<project>.language` governs GitHub artifacts; its default is
[generated from the schema](configuration.md#generated-schema-defaults).
`roles.<role>.language` overrides the project default for replies;
`roles.<role>.agentLanguage` overrides that reply language for agent channels.
Both role fields are optional language tags. The briefing reports all three
resolved languages without translating the rule catalog. In i247 the supervisor
replies to the owner in Russian, agents communicate in English, and artifacts
remain in English. See the [configuration](../config/i247.yaml).

Transport cancellation is tracked separately; the briefing points to the
[current workaround](coordinator-entry.md#tool-cancellation).
