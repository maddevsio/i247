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


## Context engineering

Give agents sufficient context at the moment they need it. Tools automate work
and sense state; context supplies knowledge, framing and behaviour. Balance both:
putting every rule in code makes the process rigid, while prose alone cannot
observe or enforce it. Deliver context directly, without skills: introductory
context may be complete, while working details arrive through tools, `next:`
hints and status indicators that say when to act.

Example: `i247 briefing --role implementer --project i247 --issue 434` supplies
startup context and points to the next action instead of inlining every manual.

## Sensors

Guides provide feedforward before action; sensors provide feedback about results
and work state. Both can be computational (deterministic checks) or inferential
(agent judgment, such as independent review), as described in
[Harness engineering for coding agent users](https://martinfowler.com/articles/harness-engineering.html).
Tests are one sensor; quota meters, readiness boards, lead time and conflict counts
are others. Make sensors configurable like plugins for i247 and future projects.
Base decisions on observed sensor data; keep missing observations unknown.

Example: `i247 capacity --project i247 --role coordinator --session actual-thread-id` reports quota observations so assignment
decisions can use measured capacity rather than assumptions.

## Lean, explicit CLI

Grow the command surface only for demonstrated needs, so an agent can learn it.
Make intent explicit: omitted flags must not silently move a task to READY.
Hint role-relevant tools at the point of use. Accept flags or JSON/Markdown on
stdin; return token-efficient text for agents and JSON for structured consumers.

Example: `i247 task-edit --project i247 --role coordinator --session "$T3CODE_THREAD_ID" --issue 434 --state auto`
explicitly requests readiness recomputation.

## Configurable process

Ship a working example and the means to adapt it. Projects must be able to
recombine and redefine topology, roles, transitions between roles, per-role
context and sensors. Treat this as the direction for configuration, not a claim
that every mechanism already exists; the [example](../examples/factory.yaml)
and schema describe today's supported fields.

Example: `i247 config reference` shows the current configuration surface when
adapting the example for another project's process.

## Prototype first, then tune

Use KISS to build a working prototype, then tune it through trials on real work.
Do not design for rare hypothetical scenarios or add defensive gates upfront;
add a guard after a real incident demonstrates the need. Tooling must speed up
our own work. Remove or simplify safeguards whose cost exceeds the risk they cover.

Example: start the [T3 CLI message-delivery trial](adr/active/allow-t3-cli-message-delivery.md)
with one observed scheduler. `i247 adr show allow-t3-cli-message-delivery --project i247`
shows that bounded decision; implementation follows in a separate task.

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

Role `senderTag` templates label agent messages; `{N}` expands to the assignment
alias suffix, preserving cycle and replacement (for example `REV-8-c2-2`).
Without an assignment alias, the shared formatter removes `-{N}` and any
remaining `{N}`, so `CRD-{N}` becomes `CRD` in both briefing and notifications.
Project `senderNames` can override a full alias with a per-agent name. Briefings
show the resolved tag when assigned, or the template without task context. These
labels guide communication; trusted CLI identity still determines authority.

Transport cancellation is tracked separately; the briefing points to the
[current workaround](coordinator-entry.md#tool-cancellation).

## Scope boundaries

GitHub issues and explicit manual reconciliation define approved scope. T3 owns
agent execution and tick wake-ups; external timers and the foreground scheduler
run sensor passes and deliver digests as scoped by
[#441](https://github.com/maddevsio/i247/issues/441). The [quota candidate decision](adr/active/provider-quota-worker-candidates.md)
records the shipped worker fallback. Further source integrations, model routing
heuristics, an agent loop or UI require a separate requirement.
Keep unknown capacity unknown.
