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

For a one-shot management workflow, set `t3.management.params.issue` in
`i247.yaml` to the number of the GitHub issue the owner approved. A continuous
management cycle can start without this setting.

```sh
i247 diagnostics
```

`diagnostics` is read-only. Resolve the first reported blocker and rerun it
until it reports `step: workflow-ready`. Use `--config PATH` to select a
specific installation if needed.
For a one-shot run, confirm the issue setting before starting. Diagnostics can
report `workflow-ready` even when the workflow has no issue selected.

## 3. Have the owner explicitly start the workflow

Once diagnostics reports `workflow-ready` and the owner has authorized the
launch, the owner runs:

```sh
i247 start
```

Only `start` launches a T3 management workflow run. If diagnostics selected a
specific configuration, use the same `--config PATH` with `start`.
