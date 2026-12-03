# Configuration examples

- [Batch delivery with product acceptance](batch-with-acceptance.yaml) uses trusted READY labels and requires independent review, exact-candidate CI and product acceptance before batch delivery.
- [Project merge with periodic reporting](project-merge-with-periodic-report.yaml) uses the labels driver, serial delivery, optional CI carryover after a proven clean base merge and a daily T3 wake-up for the supervisor.

Replace the illustrative repository and identity values before using either example. Relative project paths resolve from the YAML file. Register the permanent supervisor and coordinator threads in installation state. The workflow stages describe the coordinator's route through existing commands.

Use the [bootstrap](../../i247.bootstrap.yaml) for a new installation and the [configuration guide](../../docs/configuration.md) for field details. Run `make docs` to validate all examples and configuration fragments.

## Reading the coordinator route

| Intent | Configuration |
| --- | --- |
| Permanent supervisor and coordinator | `topology.actors.<role>.placement: standalone`. `topology.entrypoint` selects the cold-start role. State bindings record the actual chats. |
| Issue-scoped implementer, reviewer and optional acceptor | `placement: delegate` and `parent: coordinator` under each actor. Role permissions authorize the existing verbs. |
| READY assignment and stage transitions | `workflow.entry` identifies the coordinator and describes admission. `initial` selects the first stage after assignment. `stages.*.transitions` name the next stage and its `when` condition. |
| Independent review and CI | The candidate opens both paths. Review requires `TASK-IMPL`; delivery requires the review and CI results. The batch example also requires `TASK-ACCEPT`. |
| Return paths | A change request returns to implementation. A current-base refresh returns to CI; retain only evidence the delivery command can verify. Verified merge and issue closure reach the terminal stage. |
| Time units | CI polling uses `policy.ciWaitInitialMs` and `policy.ciWaitMaxMs` (30 seconds = 30000). Sensor limits and freshness use milliseconds (15 minutes = 900000). The flow wait uses `waitingMinutes` (20), stall age uses `afterHours` (1), and capacity windows use `windowMinutes` (5 hours = 300, 7 days = 10080). Verification uses `timeoutMs` (20 minutes = 1200000). Schedules use `intervalSeconds` (5 minutes = 300, 10 minutes = 600, one day = 86400). |

Read the route from the same configuration the commands use:

```sh
i247 briefing --config examples/config/batch-with-acceptance.yaml --role coordinator --section 'startup:Workflow route'
i247 briefing --config examples/config/project-merge-with-periodic-report.yaml --role coordinator --section 'startup:Workflow route'
```
