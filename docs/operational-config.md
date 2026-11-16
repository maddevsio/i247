# Operational configuration

The live default is `i247.yaml`. Roles, models, workflows, gate thresholds
and the store driver remain reviewed code. The illustrative `examples/factory.yaml`
documents a new installation. `i247 config reference` renders the current schema
without loading live configuration or the operational store.

Role IDs are configurable. Operational writes require `github.update` and
`config.operational`. Task creation, editing, leaving backlog, findings and triage
require `task.create`, `task.edit`, `task.backlog`, `finding.write` and `task.triage`
respectively, alongside the existing write permission. `supervision.read` selects
supervisor briefing sections; the coordinator comes from `topology.coordinator`.
The tracked examples grant the same authority as the i247 installation.

Each project may select `operational: { driver: github-variables }` or
`operational: { driver: file, path: ../.state/example.local.yaml }`.
Paths resolve relative to the config file. File stores must be outside the project
or in its ignored `.state/` directory. The overlay is a YAML mapping from dotted
keys to values. Writes use a private temporary file and atomic rename.
GitHub stores use one Actions repository variable per key, prefixed `I247_`:
uppercase the full project-relative dotted key and replace punctuation with `_`.
For example `ci.runners` becomes `I247_CI_RUNNERS`, and
`capacity.throttle.providers.codex.spendCredits` becomes
`I247_CAPACITY_THROTTLE_PROVIDERS_CODEX_SPENDCREDITS`.
Values are JSON (also readable as YAML). Unrelated repository variables are ignored;
unknown `I247_` variables and invalid values refuse rather than falling back.
GitHub variable reads use the shared metered transport with pagination.
Read/write permissions for Actions repository variables are required.

Operational keys include `capacity.github.reserve` and `capacity.github.graphqlReserve`,
plus configured `tasks.maxActive` and
`supervision.featureFreeze` owner policy for the supervisor briefing, plus configured `supervisor.threadId` and
`deliveryAuthority.threadId` routing addresses, configured `scheduling.command` host argv, `ci.runners`, `ci.precedence`,
`delivery.strategy`, `delivery.batch.max`, each configured provider's
`capacity.throttle.providers.<provider>.spendCredits` and `.windows`, plus
`capacity.throttle.github.core.thresholds` and `.graphql.thresholds` where
configured. Window arrays include minute selectors and entry/recovery thresholds;
threshold rows include the narrow strategy's positive `maxImplementers` cap.
Arrays replace as a unit so cross-field constraints remain enforceable. Only
already configured provider/bucket keys are eligible. These values tune routing and running
capacity; verification limits and delivery gates remain structural.

```sh
i247 config show --project i247 --format json
i247 config set --project i247 --role coordinator --session "$T3CODE_THREAD_ID" \
  --key ci.runners --value 2
```

`config show` also reports the resolved `delivery.strategy` and its effective
per-candidate CI cap. Both `delivery.strategy` and `delivery.batch.max` are
operational keys: `serial` sends one decided PR per candidate CI, `batch` honors
`delivery.batch.max`, and an omitted strategy keeps the legacy max-based behavior.
Freshness, the sole-delivery guard, identity/review gates and evidence protocol
remain structural; a composition switch needs no PR or delivery cycle.

Remove an override and restore the tracked value with the same authority:

```sh
i247 config unset --project i247 --role coordinator --session "$T3CODE_THREAD_ID" \
  --key ci.precedence
```

`unset` deletes the selected repository variable or removes only that key from the
file mapping. An absent override is a no-op; structural keys are refused even
when absent. It accepts no `--value`. The result and subsequent `show` report the
tracked value with source `tracked`, while other overrides remain in effect.
Validation, released-writer checks and explicit retry rules apply to both writes.

Use JSON/YAML spelling for `--value`, including `true` and `false`. `show` lists
values and `tracked`, `file` or `github-variables` sources. A successful set affects
the next capacity/admission invocation without setup, reference regeneration or a
commit. Failed validation leaves the store unchanged. A failed GitHub write may
have reached the server: inspect `config show`, then explicitly retry the same
command. There is no claim of exactly-once external execution. Concurrent operators
must serialize changes to the same store; a file update replaces the mapping
observed by that invocation. No change history or audit issue is kept, by owner
decision in #349.

Inspect the schema without reading installation files or stores:

```sh
i247 config reference
i247 config reference --format md
i247 config reference --format html
```

HTML prints the saved view path. Wildcards name dictionary members; `[]` names
array items. Operational flags reflect schema metadata; array policies are
replaced as whole values by `config set`.
The [commented example](../examples/factory.yaml) and [schema](../src/config/config.ts)
remain the owning sources.

## Delivery revision reports

`i247 config apply --project example --config /selected/i247.yaml --role <configured-coordinator> --session <actual-thread>`
validates the existing effective configuration and reports the first supported
slice, `delivery.strategy`. It uses the existing loader and file/GitHub stores;
`config set`/`unset` and direct edits still affect the next invocation without apply.
Apply is reporting and notification, not an activation gate. Existing actions
keep their invocation snapshot and candidate identity.

JSON, human output and queued announcements derive from one safe report:
old effective -> new desired, observed baseline revision (or unknown), ready for
next invocation versus actually consumed, restart facts and a minimal next-action
hint. `mode`/`batchMax` describe actual queue composition, including serial
head-contains-base behavior. The existing delivery-batching rule is included;
refresh that rule before the next queue action, not every rule or a full briefing.
No arbitrary config, executable argv or secret values enter this projection.
The first old effective is unknown until a real queue selection supplies evidence.
Repeated apply cannot turn an unconsumed desired revision into an observed baseline.

The configured topology coordinator and selected `scheduling.threads` mapping
supply the recipient; existing `scheduling.command` queues into that existing
session. Pending or uncertain delivery persists and retries on the same apply.
Missing mapping remains pending: configure the existing session then retry apply.
A successful send means queued, not read or consumed; uncertain sends can duplicate
and carry the same revision. Unchanged apply does not resend confirmed recipients.
Relevant coordinator turn/briefing context restates the revision to repair a missed
announcement. New routing supersedes stale pending recipients. No agent is launched,
STEERed, interrupted or restarted automatically; manual STEER remains available.

Private `.state/config-application/<selected-config-and-project-key>.json` contains
only the current safe revision/projection (including the observed baseline and
configured recipient), pending deliveries and latest queue-consumed revision.
There is no action/candidate history, metrics collector or alternate config store.
Actual queue context adoption records consumption of its exact invocation snapshot;
its result exposes the adopted revision and strategy. Recording failure reports
unavailable evidence without blocking existing queue execution. Apply/briefing/send
alone cannot acknowledge consumption. Remote/uninstrumented consumers remain unknown.

`config apply --key scheduling.command` is diagnostic only: a foreground schedule
loop captures configuration once, so an existing running loop would require a
manual graceful stop/relaunch by its process owner. Old effective remains unknown
without evidence; desired argv is redacted and status stays pending/restart-required.
This command performs no process observation, scheduler instrumentation, config
mutation or restart. Other settings have unknown application semantics in this
slice; no all-configuration applied claim is made. Invalid configuration preserves
application evidence and emits no change announcement. Live strategy trials and
natural post-delivery acceptance require their separately authorized action.
