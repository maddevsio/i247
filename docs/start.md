# Start i247

Run these commands from the target repository root using the installed `i247`
command. Install the i247 management workflow and enable Workflows in Labs on
the T3 server you plan to use.

Run `i247 hello` for setup guidance, then `i247 diagnostics` to check readiness.
Only the owner's explicit `i247 start` launches a T3 management workflow run.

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

On a clean installation, ask the owner to select the approved GitHub issue for
the first `i247-management` run. Set `t3.management.params.issue` in `i247.yaml`
to that issue number before starting.

```sh
i247 diagnostics
```

`diagnostics` is read-only. Resolve the first reported blocker and rerun it
until it reports `step: workflow-ready`. Use `--config PATH` to select a
specific installation if needed.
`workflow-ready` can appear before an issue is selected. Before proceeding,
confirm that the selected configuration contains the owner's issue number.

## 3. Have the owner explicitly start the workflow

Before the first start, add `/.i247/` to the target repository’s `.gitignore`
when using the default local state directory.

Once diagnostics reports `workflow-ready` and the owner has authorized the
launch, the owner runs:

```sh
i247 start
```

If you ran diagnostics with `--config PATH`, use the same path with `start`.

If the start response is lost, repeat the original `i247 start` command with
the same configuration path and unchanged management parameters. This preserves
the launch key so i247 can recover the existing run ID. If T3 shows that
`resolve-management-roles` paused because the launch receipt was missing,
resume that run in the same T3 environment after i247 returns its receipt:

```sh
t3 workflow resume RUN_ID
```
