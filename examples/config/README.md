# Configuration examples

- [Batch delivery with product acceptance](batch-with-acceptance.yaml) uses trusted READY labels and requires independent review, exact-candidate CI and product acceptance before batch delivery.
- [Project merge with periodic reporting](project-merge-with-periodic-report.yaml) uses the labels driver, serial delivery, optional CI carryover after a proven clean base merge and a daily T3 wake-up for the supervisor.

Replace the illustrative repository and identity values before using either example. Relative project paths resolve from the YAML file. Register the permanent supervisor and coordinator threads in installation state. The workflow stages describe the coordinator's route through existing commands.

Use the [bootstrap](../../i247.bootstrap.yaml) for a new installation and the [configuration guide](../../docs/configuration.md) for field details. Run `make docs` to validate all examples and configuration fragments.
