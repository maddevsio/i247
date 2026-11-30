# Configured verification

Run `i247 verify --role implementer --session <actual-thread-id>
--revision <full-sha> --check quality --checkout <expected-root>` with optional CONFIG.
The role must hold the internal verification permission; startup identity never
comes from operation payload fields. The named check resolves through trusted
project configuration. Callers cannot supply shell commands or target arguments.

The runner requires the expected real Git root, clean worktree and exact HEAD
before and after the configured Make target. Set `verification.<check>.timeoutMs`
from 1 to 1,800,000 milliseconds. The bootstrap example uses 1,200,000 milliseconds.
The runner removes inherited Make control variables. Nonzero exits, spawn
failures, signals, stale revisions or changed worktrees cannot pass.

Use `--format json` for the complete result with command, checkout, before/after revisions, exit code,
signal, error and up to the first 8 KiB from each output stream. The runner
captures output in temporary files so a verbose gate can complete. A failed
result also fails the CLI command.
Retain the actual output/log and publish references through the existing owned
GitHub progress operation; the runner does not create a local evidence database
or assert GitHub ownership or acceptance. Independent review and acceptance still
require their own assigned exact-revision/current-cycle decisions.

## Entry-point tests

`npm test` builds the current source before Vitest starts. The small process suite
in `tests/main.test.ts` runs `dist/main.js` to check real exit codes, stdout,
stderr and retry behavior without paying for a TypeScript loader on every case.
`tests/config/tracked-config.main-input.non-isolated.test.ts` calls the same production `runMain` function for the
parameter/config matrix, capturing process output and restoring process state.
For direct `npx vitest` runs that include process tests, run `make build` first.

Source launcher behavior remains covered in `tests/quality/quick-check.cli-launcher.non-isolated.test.ts` and
`tests/quality/quick-check.bootstrap-launcher.isolated.test.ts`. Executable handoff checks live in
`tests/quality/quick-check.bootstrap-handoffs.non-isolated.test.ts` and `tests/bootstrap/bootstrap.bootstrap-repositories.non-isolated.test.ts` so
Vitest can schedule them independently. Existing process and test timeouts and
all quality thresholds are preserved.

The [black-box checks](../tests/fixtures/conformance/README.md) run only the built executable
against JSON scenarios and recorded GitHub process replies. Every `make check`
includes one successful invocation per verb, validates its recorded response schema
and checks its request trace (target at most 30 seconds). `make quick` includes that
smoke when related files change. Schemas are recorded from `--schema`; the full
matrix also validates responses against the executable's current `--schema` output.
`I247_CONFORMANCE_BINARY` selects a replacement executable without changing data.

`make conformance` runs the full success/refusal/retry matrix, including live verb
catalog and `--schema` checks. Automation runs this separate phase only on CI push
to main and before harness install/update. It is omitted from ordinary candidate
checks while all unit tests, 100% source coverage and static gates remain mandatory.
The last delivered change's owner fixes a failed main conformance phase.

## Configured local verification

Local `make quick`, `make check`, `npm test` and `npm run conformance` wait
before expensive work when host load5 exceeds the effective
`sensors.host-load.thresholds` load5 policy. The nearest `i247.yaml`
is used unless `CONFIG` selects another file; operational overrides apply.
Admission prints one waiting line, samples every 30 seconds and fails after
ten minutes so the caller can retry. `CI=true`, unavailable load and missing or
disabled load5 policy skip admission. File-filtered test/conformance runs bypass
it; Vitest parses the filters, so option values do not count as file filters.

Project `ci.localCheck` selects `full` (`make check`) or `quick`
(see [schema defaults](configuration.md#generated-schema-defaults))
(`make quick`) before pushing. Exact-head CI must always pass full `make check`
with unchanged coverage and quality gates. Quick runs organisation (including documentation drift), adr, combined lint and type checking,
duplicates, deadcode and healthgate before Vitest tests related to tracked and
untracked changes since the merge base with origin/main. It builds the CLI before
related tests, as npm test does, so process tests use current code. It disables coverage
only for that related subset; CI proves full coverage. Missing merge-base facts
fail closed. Set VITEST_MAX_WORKERS=1 on a shared development host.

CI exposes each gate as a named job step in that same order, then tests and
build. ci-status reports failed native steps while a run is pending; --wait
streams the name immediately and the bounded failed-step log tail after the
job ends. Missing logs remain unavailable and cannot change CI conclusions.

## Test organisation

Place tests beside their source domain under `tests/<domain>/`; name the file
`<owner>.<behavior>.test.ts` when it supplements an owning module. Test the owning
function with controlled clock, filesystem and process boundaries. CLI routing
and parameter matrices call `runCli` or `runMain` in-process; use a subprocess
when asserting real stdin, exit status, launcher handoff, process exclusion or
retry environment. Keep a small executable smoke and the independent conformance
matrix for protocol compatibility.

Share fixtures only for the same boundary and reset their mutable state before
each test. Prefer adding cases to a focused existing suite over another tiny file
that reloads the whole CLI graph. Keep distinct module mock environments isolated.
A consolidation must preserve every assertion and map original test names/files
to their replacement; 100% coverage alone does not prove behavioral equivalence.
See the [suite review](test-suite-review.md) for inventory and mapping evidence.

## Issue #901 T3 pilot (v24)

On 2026-11-30, the standard `i247 start` command launched
`i247-management` v24 run `6a3cb21fbc065002c93f41d8978270e0` using
implementation revision `8f4c4c95f914055e48fd724ea0abd1bd9c1f3414`.
The pilot used a separate local T3 server and workflow state directory. Its
continuous observation configuration supplied no issue for assignment. The live
GitHub board exposed ready issues #878 and #901 to the isolated installation.

| Completed checkpoint | Result |
| --- | --- |
| `initial-flow` | `{"stopped":false,"wouldWake":[878,901],"recorded":[878,901]}` |
| `initial-would-wake-coordinator` | `{"run":"6a3cb21fbc065002c93f41d8978270e0","issues":[878,901]}` |
| `coordinator-flow-pass-1-flow` | `{"stopped":false,"wouldWake":[],"recorded":[878,901]}` |
| `coordinator-flow-pass-2-flow` | `{"stopped":true,"wouldWake":[],"recorded":[878,901]}` |

The T3 run receipt contained exactly one `would-wake-coordinator` checkpoint.
The first periodic observation retained both issues and emitted no second
diagnostic. The second periodic observation saw the pilot's STOP and returned no
wake candidates. The receipt contained no assignment or task invocation steps.

From v25, the `*-flow` checkpoint itself contains the diagnostic in its
`wouldWake` field. The coordinator readiness probe queries one GitHub page of
up to 20 open issues with the configured ready label and up to 20 with the
managed in-progress label. It combines the latter with active workflow receipts.
An unavailable or incomplete occupancy index produces an unknown observation.
The current probe additionally requires an explicit exclusive assignment
authority declaration because a completed GitHub label page can omit active
legacy assignments. The pilot evidence below predates this requirement.
It reads no PR or CI inventory. A missing issue on an incomplete page does not reset deduplication.

The v25 follow-up used the standard `i247 start` command in an isolated T3
installation with no issue selected for assignment. Run
`eb419c2dbbef8e7694172096942b608a` observed #901 and #878 in `initial-flow`.
Its first two periodic observations recorded an empty `wouldWake` and retained
both issues. After STOP, `coordinator-flow-pass-3-flow` recorded
`stopped: true` with an empty `wouldWake`. No assignment or task invocation
was recorded. The live ready-label query returned both issue IDs at one
GitHub GraphQL point.

Run `35eb16f7b01cba60b087dcd786c4b2e1` exercised the occupancy-aware
implementation with `roles.coordinator.sensors: [flow]`. The launcher recorded
`[901,878]` at startup, an empty `wouldWake` on the next observation, and an
empty `wouldWake` at STOP. The run completed with no assignment steps.
Transport instrumentation counted two bounded readiness/occupancy queries.
There was one full-board read during startup and no additional full-board reads
during periodic observation. The coordinator's periodic sensor results did not
include the built-in full-inventory flow.

## Isolated continuous queue acceptance for #917

Run the controlled regressions from the candidate checkout.

```sh
node --experimental-strip-types tests/fixtures/workflow-implementation/probe.mjs parallel-delivery
node --experimental-strip-types tests/fixtures/workflow-implementation/probe.mjs delivery-stop
make test TEST_ARGS='--run --coverage=false tests/runtime/workflow-check-process.isolated.test.ts tests/runtime/management-observation.isolated.test.ts tests/task/workflow-task-admission.isolated.test.ts'
```

For native evidence, reserve a disposable workspace and fixture GitHub transport
with its own approved queue and CI. The fixture transport must refuse every
request outside the sandbox. The workspace remote and the actor credentials must
also be restricted to the fixture repository. Use a new T3 data directory and a
new i247 state directory. Mount the scenarios from the candidate checkout.

```sh
export I247_917_T3="$(mktemp -d)/t3"
export T3CODE_HOME="$I247_917_T3"
mkdir -p "$T3CODE_HOME/userdata"
printf '{"workflowsEnabled":true}\n' > "$T3CODE_HOME/userdata/settings.json"
node --experimental-strip-types --input-type=module -e \
  'import {installWorkflows} from "./src/runtime/install-workflows.ts"; installWorkflows(process.cwd(), process.env.T3CODE_HOME)'
make build
```

Set `I247_917_CONFIG` to the absolute path of the disposable config. Set
`I247_917_GH_BIN` to the directory with the restricted `gh` and
`I247_917_WORKSPACE` to the disposable workspace. In a dedicated terminal start
the host, with its output kept private because it includes pairing credentials.

```sh
: "${I247_917_CONFIG:?}" "${I247_917_GH_BIN:?}" "${I247_917_WORKSPACE:?}"
PATH="$I247_917_GH_BIN:$PATH" I247_WORKFLOW_CONFIG="$I247_917_CONFIG" \
  t3 serve --base-dir "$T3CODE_HOME" --host 127.0.0.1 --port 18597 --mode desktop --no-browser "$I247_917_WORKSPACE"
```

In a second terminal use the same environment variables and the candidate
checkout. Register the disposable workspace and set the config's T3 environment
and project selectors to the isolated server and the resulting project. Configure
the as-built role routes, approved ready and waiting labels, active label,
`tasks.maxActive: 2`, management intervals and exclusive assignment authority.
Leave the single-issue selector unset. Enable the fixture owner escalation
channel. Then start and record the run.

```sh
t3 project add --base-dir "$T3CODE_HOME" --title 'i247 917 fixture' "$I247_917_WORKSPACE"
curl -fsS http://127.0.0.1:18597/.well-known/t3/environment | jq -r .environmentId
export PATH="$I247_917_GH_BIN:$PATH"
node bin/i247.mjs diagnostics --config "$I247_917_CONFIG"
node bin/i247.mjs start --config "$I247_917_CONFIG" --format json | tee "$T3CODE_HOME/start.json"
I247_917_RUN="$(jq -r .runId "$T3CODE_HOME/start.json")"
t3 workflow show --base-dir "$T3CODE_HOME" --json "$I247_917_RUN" > "$T3CODE_HOME/management.json"
```

Seed two independent ready issues, a third issue waiting on one of them and an
unapproved issue. Use fixture barriers to hold the first two implementation
children open while sending a host observation above the configured fixture threshold to each audience.
Release the implementation children once both role dispositions are recorded.
Configure one actionable CI failure and one temporary pre-merge failure. Hold
the second accepted delivery until the first delivery advances the sandbox
base. Record the refreshed CI tuple, new independent decision receipts and the
guarded merge. Close the dependency through the first delivery and observe the
third child under the same parent. During a quiet pass capture the no-action
checkpoint and its absence of a corresponding agent step. Replay a fixture
fault and compare the mutation log before and after recovery. Finally run STOP.

```sh
: "${I247_917_SUPERVISOR:?}" "${I247_917_COORDINATOR:?}"
t3 workflow start --base-dir "$T3CODE_HOME" --key fixture-917-supervisor --json \
  --input "$(jq -nc --arg a "$I247_917_SUPERVISOR" '{audience:$a,id:"fixture-917-supervisor"}')" i247-observe-host
t3 workflow start --base-dir "$T3CODE_HOME" --key fixture-917-coordinator --json \
  --input "$(jq -nc --arg a "$I247_917_COORDINATOR" '{audience:$a,id:"fixture-917-coordinator"}')" i247-observe-host
```

After the fixture barriers have released and the run receipts have been recorded,
stop the isolated installation and capture its final trace.

```sh
node bin/i247.mjs stop --config "$I247_917_CONFIG"
t3 workflow show --base-dir "$T3CODE_HOME" --json "$I247_917_RUN" > "$T3CODE_HOME/final-management.json"
jq '[.steps[] | {name,kind,status,threadId}]' "$T3CODE_HOME/final-management.json"
```

Keep the parent and child run receipts, exact CI tuples, published decision
references and redacted fixture mutation log. Compare independent agent thread
IDs, invocation keys, issue and head identities, and the number of merge and
close mutations. The native registration smoke only proves that T3 loads the
scenarios. Product acceptance also needs the sandbox transport and real agent
turns for the controlled queue described here.
