# Declarative configuration examples

- [Batch delivery with product acceptance](batch-with-acceptance.yaml) uses trusted READY, independent review, product acceptance, and batch delivery.
- [Project merge with periodic reporting](project-merge-with-periodic-report.yaml) uses labels and ordinary READY, independent review, a project-owned merge, and a separate daily pass that reports to the supervisor. It opts in to CI carryover for proven disjoint base merges.

Both examples start CI for the exact candidate and allow independent review while CI runs. Delivery waits for both results. Role permissions apply to the role that owns each operation.

The repository and identity values are illustrative. Use [the canonical bootstrap template](../../i247.bootstrap.yaml) to generate a configuration with `i247 init`. See the [configuration guide](../../docs/configuration.md) for the required fields.

The CI suite [checks every YAML file in this directory](../../tests/cli/config-cli.check.isolated.test.ts)
through `i247 config check`. Run the same route probes locally:

```sh
node --import tsx tests/fixtures/workflow-implementation/probe.mjs declarative-ready-docs
node --import tsx tests/fixtures/workflow-implementation/probe.mjs declarative-project-base-refresh
```

The probes use the production configuration loader and isolate GitHub, T3 and
clock effects. The second probe also verifies the daily report to the supervisor.
