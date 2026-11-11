# project-24-7

A small CLI harness for GitHub task coordination around T3 Code. GitHub issue
bodies hold canonical assignments, requirements snapshots, progress and independent
decisions. Native GitHub observations supply PR/CI facts. T3 owns conversations,
execution, models and schedules.

Node.js 22.13 or newer and authenticated `gh` are required. Install pinned
dependencies with `make setup`; run `make help` for the supported command catalog.
Make executes authored TypeScript directly through the pinned tsx runtime.

Start with the configured role and project:

```sh
make context-get ROLE=coordinator PROJECT=sample
make task-status PROJECT=sample ISSUE=26 FORMAT=brief
make task-status PROJECT=sample ISSUE=26 FORMAT=json
make command-help COMMAND=task-update ROLE=coordinator PROJECT=sample
```

Bootstrap lists executable role-appropriate Make commands, required inputs,
context pointers and authority. It reads configuration only; it claims no work.
`command-help` returns the same JSON input schema used by execution. The brief is UTF-8 JSON bounded to 6 KiB; full JSON contains history and evidence.
Its advisory observations retain yes/no/unknown, reasons, references and next actions; admission yes is advice, not runtime permission. If essential facts cannot fit, brief fails with the full JSON command instead of hiding them.
Get current
version, assignment/cycle and permitted next action from `task-status`; use the
actual assigned T3 thread ID as `SESSION`. Configuration `roles.<id>.permissions` holds internal authorization policy,
not advertised endpoints. Selecting a role is a trusted local operator boundary,
not OS authentication against unrestricted shell users.

Publish an authorized operation from a JSON file:

```sh
make task-update PROJECT=sample ROLE=implementer SESSION=actual-thread-id INPUT=operation.json
make task-decision PROJECT=sample ROLE=reviewer SESSION=actual-review-thread-id INPUT=decision.json
```

Commands enforce role, current ownership, version, requirements hash, revision,
cycle, independent decisions and explicit retry identity. Keep the same request ID
when retrying a pending operation. Publication failures remain visible; inspect
current canonical state before retrying. GitHub writes are not transactional.
One writer acts on each conflicting body at a time. The configured account must
match the body writer. No manual body editing is needed for normal operation.

```sh
make pr-status PROJECT=sample PR=30 ISSUE=26 FORMAT=markdown
make pr-check PROJECT=sample PR=30 ISSUE=26 SHA=full-candidate-sha
make ci-status PROJECT=sample SHA=full-candidate-sha
make capacity
```

`make capacity` uses `capacitySource` in `examples/factory.yaml`, connected to Fleet on this machine.
To connect elsewhere, set its `cwd` to your Fleet checkout; `command` is `[make, -s, agent-capacity, FORMAT=json]`.
`cacheFile` holds sanitized observations in ignored `.state/`; paths are relative to the config file.
Read `products[].quota` for quotas and `observed_at`/`freshness` for age; `cached: true` means reuse within 60 seconds.
Without `capacitySource`, capacity is `unknown`; failed sources also remain `unknown`, never inferred availability.

Every project-scoped command requires an explicit configured `PROJECT`; use the
same `CONFIG` and project in subsequent commands, and match `projectId` in task
operation JSON. `capacity` and `ci-check` are factory-wide. Project roots are
relative to the configuration file, and project readiness selects the repository
and CI workflow. Missing project CI is reported as unavailable. For a two-target
configuration, adapt [examples/two-target.yaml](examples/two-target.yaml), then run:

```sh
make context-get ROLE=implementer PROJECT=alpha CONFIG=examples/two-target.yaml
make ci-status PROJECT=alpha CONFIG=examples/two-target.yaml SHA=full-candidate-sha
make context-get ROLE=implementer PROJECT=beta CONFIG=examples/two-target.yaml
```

The example repositories and checkouts are placeholders and must be configured
for the actual targets before use.

CI adds a generated `brief` with exact SHA/run/attempt, failed stage, available
bounded diagnostic, observed gate metrics and next action. The same structured
result produces one Actions summary. See the [check-result contract](docs/ci-brief.md).
The workflow retains mandatory locked installation, marker/lock verification and
conditional cloud caching; see [cache behavior](docs/npm-cache.md).

Roles may optionally declare an ordered `candidates` list. Each entry specifies
`profile`, `provider` and `model`; provider and model must exactly match that
configured profile. For example:

```yaml
candidates:
  - profile: default
    provider: codex
    model: configured-in-t3
```

`make capacity` includes each role's configured candidates, their advisory
provider-level observation and freshness, and a next action. It does not infer
candidates from the role's default profile or authorize a launch. A provider
observation does not establish model-specific availability. Missing checks or observations stay unknown. Read JSON status as the CI result;
command exit success alone does not prove CI success. Configured contract selectors
and required checks govern readiness. Root handles current user-approved GitHub
tasks and explicit manual reconciliation within the delegated product scope.
See [coordinator entry](docs/coordinator-entry.md) for routing policy.

`make verify ROLE=implementer SESSION=actual-thread-id PROJECT=sample
REVISION=full-sha CHECK=quality CHECKOUT=/expected/checkout` runs only the named
configured Make target on a clean exact revision, checking identity before and
after execution. It returns bounded JSON command/result evidence; publish relevant
evidence through the owned GitHub operation. It does not manufacture assignment
ownership, acceptance or a durable verification record. See
[verification](docs/verification.md).

Every finished implementation must pass `make check`: typecheck, lint, tests with
100% statements/branches/functions/lines, zero JSCPD clones, zero dead-code findings,
and build. No threshold weakening or suppressions.
GitHub Actions runs the same gate on the configured Fleet runner; verify exact SHA,
runner and terminal job results. `NAPI_RS_FORCE_WASI=error make check` reproduces
the supported WASI binding path. Build artifacts are optional outputs, not CLI
inputs. GitHub issues are the sole task and requirements source; no parallel specification workflow is required.

Follow [worker completion protocol](docs/worker-protocol.md) for assignment, publication, explicit retries, manual candidate CI and independent decisions.
