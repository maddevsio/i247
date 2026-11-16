# Installation and operational migration

`make install` installs a launcher pointing to the factory checkout into a writable
PATH directory. Keep that checkout on clean main for live writes. `BINDIR` selects
an explicit installation directory; it must already be on PATH for bare `i247`.
Configuration discovery walks from cwd upwards to the nearest `i247.yaml`.
`--config` overrides discovery; the installation config remains a fallback for
existing callers outside a target checkout. Project roots and operational file
paths resolve against the selected configuration's directory.

The committed root config contains no live thread IDs. The supervisor performs
the following migration after #623 merges; these are deferred live operations,
not implementation evidence. Export the current operational variables first and
record the active coordinator/supervisor thread IDs and startup-friction command.

1. On clean main, run `make install`, then `i247 --version` from another directory.
2. Preserve and remove the old repository variables with `gh variable list`,
   `gh variable get NAME`, and `gh variable delete NAME`, selecting `--repo maddevsio/i247`:
   `I247_SUPERVISION_MAXACTIVEIMPLEMENTERS`, `I247_SINKING_AGEHOURS`,
   `I247_SINKING_OWNRETURNS`, and `I247_SINKING_EXTERNALRETURNS`, if present.
   Old keys are intentionally unsupported; remove them before using the new CLI.
3. From the i247 root, use `i247 config set --project i247 --role supervisor --session ACTUAL_SUPERVISOR --key KEY --value VALUE` for these values:

   | KEY | VALUE |
   | --- | --- |
   | `tasks.maxActive` | Preserved active implementer limit |
   | `tasks.stall.afterHours` | `1` |
   | `tasks.stall.ownReturns` | Preserved own return limit |
   | `tasks.stall.externalReturns` | Preserved external return limit |
   | `supervisor.threadId` | Actual supervisor thread ID |
   | `deliveryAuthority.threadId` | Actual delegated authority thread ID |
   | `scheduling.threads` | JSON map of active supervisor and coordinator thread IDs |
   | `sensors.startup-friction.command` | Preserved argv, with the current coordinator thread ID |

4. Replace schedule invocations of the local config copy or checkout-relative
   launcher with `i247 --config /absolute/i247/i247.yaml --project i247 schedule loop`.
   Preserve existing schedule arguments. Stop the old loop before starting its replacement.
5. Run `i247 config show --project i247`, `i247 briefing --project i247 --role coordinator`,
   and `i247 schedule run --project i247 --dry-run`. Confirm effective values and
   sources, active recipients and unchanged schedule selection; retire the local copy.
   Future coordinator replacement updates `scheduling.threads` and the sensor command
   through `config set`, with no committed config change.

Notetaker configuration migration is deferred to #589: move its existing config
into the notetaker repository as `i247.yaml`, set the project root to `.`, migrate
`supervision.maxActiveImplementers` to `tasks.maxActive`, `sinking` to `tasks.stall`
(`ageHours` becomes `afterHours`) and `deliveryQueue` to `delivery.queue`. Transfer
thread bindings to its operational store. Open the notetaker PR for the owner to
merge, then follow the same installed-CLI and read-only verification steps there.
