# Start i247

Run these commands from the target repository root using the installed `i247`
command. Install the i247 management workflow and enable Workflows in Labs on
the T3 server you plan to use.

## 1. Inspect setup with hello

```sh
i247 hello
```

`hello` is read-only and reports the next setup step. If there is no root
`i247.yaml`, initialize workflow mode with both selectors. Replace
`YOUR_T3_PROJECT` with your T3 project selector and `YOUR_T3_ENVIRONMENT_ID`
with the ID of the environment for that project.

```sh
i247 init --t3-project YOUR_T3_PROJECT --t3-environment YOUR_T3_ENVIRONMENT_ID
```

Review the preview and confirm to write `i247.yaml`. Add `--defaults` to the
same command for non-interactive initialization. Both selectors populate
`t3.management.params.project` and `t3.environmentId`. Existing configuration
files are protected from overwrite.

Review the detected repository and CI jobs, artifact language, provider profiles
and task field mappings. Run `i247 config check` for local validation. Use the
[onboarding reference](onboarding.md) for the target CI contract and bootstrap PR.
The owner authorizes scope and handles the one-time bootstrap merge.

## 2. Check readiness with diagnostics

The tracked i247 configuration starts continuous management. Supply the
following variables to the launcher and the T3 workflow host:

- `I247_T3_ENVIRONMENT_ID` identifies the T3 environment that hosts the workflow.
- `I247_T3_PROJECT` selects the T3 project where the workflow opens role threads.

See [the environment example](../.env.example) for optional telemetry and
Telegram settings. Keep installation-specific values private.

The supervisor and coordinator observation intervals and queue capacity are
already configured. Management waits when there is no admitted work. Eligible
issues require a recorded coordinator selection before assignment and child
startup.

```sh
i247 diagnostics
```

`diagnostics` is read-only. Resolve the first reported blocker and rerun it
until it reports `step: workflow-ready`. Use `--config PATH` to select a
specific installation if needed.

Set `t3.management.reworkLimit` to control returns to the implementer after
the initial attempt. The default is five. Zero disables automatic rework. Use `infinite` to keep
returning actionable failures to the implementer without an attempt limit.
The task workflow records the limit when it resolves the implementer route.

Native T3 waits for green exact-candidate CI before starting technical review by
default. To overlap them, configure a review stage in `workflow.stages` that
requires only the implementation outcome. The recorded implementation starts
both CI and review. Acceptance and delivery still require green CI and the
independent decisions for the exact revision.

Periodic management skips the built-in full-inventory `board`, `flow`,
`delivery-waste` and `thread-observation` sensors. The bounded readiness
checkpoint can emit wake diagnostics when
`t3.management.exclusiveAssignmentAuthority: true` declares that this
management workflow owns all assignments in the repository. Leave it unset
until other assignment writers are disabled and their active assignments
are resolved. Occupancy is unknown by default. For full inventories, use
`i247 sense` explicitly.

For a one-shot run, set `t3.management.params.issue` to one owner-approved
issue and omit the supervisor and coordinator observation intervals.
After CI, review and acceptance, the workflow uses the coordinator's delivery
permissions to run guarded delivery for the admitted PR. The run finishes
after it verifies the merge and issue closure. If delivery is refused, the
workflow records the error in the delivery step.

## 3. Have the owner explicitly start the workflow

Before the first start, add `/.i247/` to the target repository’s `.gitignore`
when using the default local state directory.

Once diagnostics reports `workflow-ready` and the owner has authorized the
launch, the owner runs:

```sh
i247 start
```

Only `start` launches a T3 management workflow run. If diagnostics selected a
specific configuration, use the same `--config PATH` with `start`. The owner can
activate STOP with `i247 stop` using the same configuration.

If the start response is lost, repeat `i247 start` with the same configuration.
The same launch key lets i247 recover the existing run ID. If T3 shows that
`resolve-management-roles` paused because the launch receipt was missing,
resume that run in the same T3 environment after i247 returns its receipt:

```sh
t3 workflow resume RUN_ID
```
