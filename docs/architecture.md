# Architecture

The [ADR catalog](adr/README.md) records accepted decisions and their reasons;
acceptance does not imply implementation has shipped.

Use the generated [implementation import index](reference/implementation.md)
for current source owners and their dependencies, the
[command catalog](reference/commands.md) for available entry points, and the
[configuration reference](reference/configuration.md) for fields and examples.

See the [worker protocol](worker-protocol.md) and [quality rules](../AGENTS.md)
when changing the implementation. Per-verb Zod schemas derive from the verb table in `src/commands.json`. Flags and
JSON requests share validation; help and JSON Schema derive from those schemas.
Command lifecycle descriptions remain in the [write-command reference](task-verbs.md).
