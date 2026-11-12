# Изделие 247 (*Izdeliye 247*, "Product No. 247") principles

The [ADR catalog](adr/README.md) records the factory's decisions:
[T3 and factory responsibilities](adr/active/0017-complement-t3-code.md),
[verification](adr/active/0001-one-verification-command.md),
[tool-enforced quality](adr/active/0013-tool-enforced-structure.md) and
[owned evidence and recovery](adr/active/0020-owned-exact-revision-evidence.md).
Operational quality and authority instructions remain in [AGENTS](../AGENTS.md).

## Roles

Configured profiles, roles and permissions are in the generated
[configuration example](reference/configuration.md#factory-example).
The [coordinator profile](adr/active/0002-coordinator-profile.md) and
[supervisor decision](adr/active/0018-supervisor-role.md) record accepted intent;
they do not imply every role migration has shipped. Follow the
[coordinator entry](coordinator-entry.md) or [worker protocol](worker-protocol.md)
for the role's working route.

## Inspiration and working references

The [DeepSeek Harness post](https://x.com/deepseekharness/status/2116857257245987236)
is an inspiration reference, not an executable specification.

See the [worker protocol](worker-protocol.md), [write commands](task-verbs.md),
[architecture](architecture.md) and [agent rules](../AGENTS.md).
