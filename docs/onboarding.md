# From a GitHub project to a running factory

Use a scratch GitHub repository you control for the first task. i247 supplies the
portable project configuration, plugins, sensors and CLI tools. T3 Code runs
the role threads. [Architecture](architecture.md)

## 1. Install the CLI

Check the [prerequisites](../README.md#prerequisites) and authenticate GitHub CLI
and your configured agent providers. Install the published CLI using the
[latest installer](../README.md#quick-start) and add the reported directory to
your PATH.

```sh
i247 version
gh auth status
```

For an operator-managed source installation, follow the
[verified source procedure](runtime.md#live-coordinator-entry-point).
Use the selected trusted CLI throughout the run.

## 2. Prepare the target repository

From the target checkout, confirm the default branch, write permission and
workflows. Check that GitHub Actions has an available runner for the intended
job. In the examples, replace `/path/to/your/project` with your target checkout.

```sh
cd /path/to/your/project
gh repo view --json nameWithOwner,defaultBranchRef,viewerPermission
gh workflow list
i247 hello
```

`i247 hello` selects the target config and prints the next command.
`i247 setup` guides project preparation and validation.
`i247 startup` inspects roles and schedules and shows the next launch step.
All three accept `--config PATH` and report guidance without applying it.

Read the target README, scoped agent instructions, existing quality commands,
workflow inputs and repository rules. Preserve the target's labels, instructions
and delivery convention. In a scratch checkout, prepare only the needed changes
for the [task template](../.github/ISSUE_TEMPLATE/task.md), context and real
quality gate. Include any configuration changes from the next step in the proposal.

GitHub Free private repositories can return HTTP 403 when you check branch
protection. Setup can continue in that case. i247 still requires its guarded
delivery checks for merges it performs. Enforcement for direct pushes and
merges through other paths depends on GitHub repository settings.

Where branch protection is available, check that the default branch requires
PRs and the target's real CI gate.
For conditional jobs, verify that the required aggregate check fails when a
selected required job fails. Use the actual aggregate check name in
`requiredChecks` and `ciSource.requiredJobs`.
The [manual CI contract](manual-ci.md) specifies dispatch inputs, the identity
check and the evidence that i247 reads. If exact-candidate support is missing,
start with the [shipped target workflow](../examples/ci/check.yml) and adapt it
to preserve existing triggers, jobs and quality commands.

Run `i247 setup --format json` before the first write. The `localState`
report lists configured state paths and flags missing ignore rules and tracked
files. External paths have no suggested ignore pattern. Directory-only patterns
such as `/.i247/` apply before the directory exists. Keep valid rules and include any missing patterns in the proposed
bootstrap diff. Investigate tracked files separately.
For a missing contract or permission, report the observed refusal,
what still works and the smallest remedy or material decision. Continue unaffected setup.

## 3. Write and validate project configuration

Reuse and validate an existing configuration. For a new installation, draft it
from the target scratch checkout:

```sh
i247 init --draft
```

Review the generated YAML. Init detects the repository and publishing
login, suggests a workflow and lists its jobs. It uses the target's README as
entry context. Verify the default branch, match the suggested jobs to the verified
gate and check the artifact language and profiles available in T3. For an explicit
installation, pass `--config /absolute/path/to/i247.yaml`
throughout. Paths in the config resolve relative to the selected file, so keep
the same directory layout when validating a draft in scratch space.

Use the current host catalog to identify profiles for the roles in the template.
Run `i247 config check --config /path/to/draft.yaml --bindings --format json`
to check candidates and GitHub bindings. For an existing installation, start
with the current assignments. If a provider is unavailable and policy permits a
replacement, verify the replacement through the same bindings check and include
the reassignment in the draft. Preserve independent implementation and review.
An unknown quota is a caveat. In an empty repository, continue verifying profiles
and report a missing first commit if it blocks delivery branch creation.

Use the labels driver for personal repositories or where native issue fields
are unavailable. For the native driver, map each configured priority to the
organization's exact native Priority option and run `i247 config check --bindings`.
The [bootstrap example](../i247.bootstrap.yaml) and [complete examples](../examples/config/README.md)
show current configuration options, including a project that requires product
acceptance. Confirm the desired gates and role owners before launch.

Show the owner the draft, proposed changes, pending writes and caveats together.
For a missing named branch, include the default-branch SHA returned as
`suggestedBase.sha`. For a material blocker, state what you tried, what is ready
and which decision is needed. Ask once for approval of the complete plan,
allowing the owner to override selections. After approval, apply the agreed
configuration and approved branch writes, then rerun `i247 config check --bindings` on the
resulting installation and report the outcome. If the existing setup passes
verification as-is, report the result and skip the PR.

The owner merges any bootstrap PR through the target's authorized process and
authorizes the scope and permitted delivery actions. Review the
target's existing agent instructions against the writes assigned to each role
before workers start.

## 4. Set up the T3 role threads

From a verified T3 chat rooted at the target checkout, run `i247 startup` and use
its prompts for the standalone role threads, including the supervisor and
coordinator in the generated topology. Use the configured profiles and bind each
actual T3 session as directed. Then run the [startup briefing](coordinator-entry.md)
in each role. The coordinator launches and registers task-scoped delegates as
work is admitted. In either host, start with `i247 startup --config PATH` so
the CLI can read the caller. From a plain shell, use `--ade t3` or
`--ade orca` to select a local planning backend explicitly. Startup checks
live host readiness, reports caller evidence separately, and applies
installation holds before offering launch guidance.

Use `i247 config check --config PATH --bindings --ade t3 --format json` to
inspect the role profiles in the selected environment. T3 accepts exact
instance IDs such as `team-a` and resolves a product alias such as `claude`
when one instance matches. If an alias matches several instances, choose one of
the reported IDs. If the selected instance is signed out, sign in to that
instance. A signed-in instance can have unknown quota. For standalone launches
use the `modelSelection` from startup. For assigned delegates use the `target`
from the parent's `i247 briefing --role ROLE --section launch`. Both outputs
translate logical effort to the selected model's advertised option and report
unsupported values with the available choices.

If startup reports uninitialized state or an admission hold, follow the
[installation state and OWNER resume procedure](operational-config.md) before
launching roles. Repeat startup to observe the bindings and schedules. Follow its apply hint
to reuse a matching T3 schedule, enable a paused match or create a missing task.
Resolve drift by the existing schedule ID. Run `i247 schedule loop` in a dedicated
terminal or service when the installation declares enabled i247 sensor schedules.
[Schedule setup and readback](external-schedules.md#inventory-actual-receipts-and-t3-wake-ups)

When the supervisor's T3 thread omits effort and the coordinator's timer matches,
startup checks the exact supervisor thread again. If effort remains unverified,
keep its binding and timer, continue with the coordinator's verified steps, and
check the supervisor's effective setting in that thread. Rerun
`i247 startup --config PATH --ade t3` after confirming the setting. An observed
different effort requires correcting the thread before applying its timer.

After binding the authorized coordinator session and before the first task,
provision the configured labels from the verified launcher. Use the selected
config, the coordinator role with `github.update`, and its actual session ID:

```sh
i247 config labels --config PATH --role ROLE --session ACTUAL_SESSION
```

Setup and the binding report name any missing labels and show the provisioning
command. The command verifies the configured label names by reading them back.
Rerun `i247 config check --config PATH --bindings` to confirm the full setup.

If delivery records a merge and issue closure but defers issue label cleanup,
rerun the same `i247 deliver` command. It resumes from the recorded delivery.
If sibling PR refresh reports a missing label, provision the label first and
follow the retry command in the warning.

## 5. Create the first approved task

Give the coordinator a bounded, owner-approved task. Save a Markdown request
such as the following in `/tmp/first-task.md`, adapting it to the target.

```markdown
## Problem / goal
New users need a verified way to launch the application locally.

## In scope
- Document the installation and launch sequence in README.

## Out of scope
- Application behavior changes and new dependencies.

## Acceptance criteria
- [ ] **AC-01** — A fresh user can follow README and see the documented result.
- [ ] **AC-02** — make check and CI check green on the head SHA; independent review.
```

If the project sets `ci.localCheck: quick`, use `make quick` in the final
criterion. Keep the exact-head CI and independent review requirements.

From the trusted coordinator session, use the actual session ID. Preview the
request with `--dry-run`, then remove that flag to create the issue:

```sh
i247 task-new --state auto --role coordinator --session ACTUAL_COORDINATOR_THREAD \
  --title 'Document local launch' --input-file /tmp/first-task.md --priority medium --dry-run
```

Select a priority from the project configuration. The built-in priorities are:

<!-- defaults:start priorities -->
- `priorities`: `[{"name":"critical","rank":100,"urgentMessages":true,"blocksOtherDeliveries":true,"ciPrecedence":true,"useCapacityReserve":true},{"name":"high","rank":80},{"name":"medium","rank":50},{"name":"low","rank":20}]`
<!-- defaults:end -->

`--state auto` makes the task READY when dependencies are closed and waiting
otherwise. Read the returned issue with `i247 task-status --issue N --format json`.
On uncertain creation, inspect GitHub and follow the recovery guidance for the
original request. [Issue event recovery](issue-protocol-comments.md#recovery-facts)

To adopt an existing issue, reconcile its body against the task template and use
`task-edit` with an explicit state and the configured priority and type.
[Task creation and editing](interfaces.md#creating-tasks)

## 6. Deliver and verify it

1. The coordinator reads task status, checks admission and records the actual
   specialist placement before assigning the issue. Confirm the assignment
   readback. [Coordinator entry](coordinator-entry.md)
2. The assigned implementer runs `task-start`, works in the assigned worktree,
   runs the local quality gate, opens the PR and publishes `task-impl` for its
   head. Read `ci-status` for that candidate and follow the dispatch hint when
   authorized. [Worker protocol](worker-protocol.md)
3. An independently assigned reviewer checks the current candidate. Obtain any
   additional configured decisions when their prerequisites pass. A project can
   require review approval before assigning product acceptance. [Task commands](task-verbs.md)
4. The authorized delivery role runs guarded delivery after the required
   decisions and green CI. Confirm the merged revision, closed issue and
   durable delivery receipt. Use task status to identify an outstanding owner
   and next action if the task is still open. [Delivery verification](task-verbs.md)

From either role, use `i247 board`, `task-status`, `pr-status` and `ci-status`
to trace the task. Record the next trigger when waiting. On resume, reconcile
the existing owner, candidate, schedule and pending writes before starting work.
[Coordinator resume](coordinator-entry.md) · [Installation STOP and recovery](operational-config.md)

## Project architecture decisions

Set `decisions` to a catalog path relative to the project root
(see [schema defaults](configuration.md#generated-schema-defaults)). Copy this repository's `docs/adr/template.md` and `tags.json`,
and create `active/` and `archived/` directories and a static README of naming
and supersession rules. Keep project issue URLs and evidence in the template.
The vocabulary in `tags.json` is shared by decision tags and task area labels:
`area:cli` matches tag `cli` (bare vocabulary labels also match). Unknown areas
match nothing; matching is exact, without semantic search.

Use the project's configured selector with each command:

```sh
i247 adr list --tag cli --status accepted
i247 adr show decision-title
i247 adr new --title 'Decision title' --tags cli,verification
i247 adr supersede prior-decision replacement-decision
i247 adr check
```

`new` copies the local template and derives the id from the title, refusing a
slug that already exists in either directory. Edit the decision and evidence
before committing. There is no committed index; `list` reads the current catalog.
`supersede` requires two active decisions, records both links and archives the old
record. Keep one writer per conflicting decision; distinct additions share no
mutable file. All commands support `--format json`.
Add `i247 adr check --config /path/to/factory.yaml` to the
project's own `make check`. The validator checks metadata, vocabulary, body,
status directories and references against the real catalog, including other repositories'
GitHub issue URLs.

`task-status --issue N` and `briefing --role implementer --issue N` show matching
active decision ids and titles only. Independent reviewer briefings accept the same
issue selector. Without a task, briefing does not load a decision list. Open individual
records with `adr show` when needed. Projects without a catalog have no matches.

Use `i247 config reference --format text|md` for a compact schema-derived
reference, and `i247 config show` for effective operational values. Use
`i247 <verb> --help` / `--schema` for current command inputs. No generated
reference documents are committed or generated during delivery.

## Repositories without native task fields

Choose `tasks.driver: labels` for a personal repository or an
organization without GitHub issue types and the native Priority field. Keep
`native` (the default) when those organization definitions are available. Changing
drivers does not migrate existing tasks.

```yaml
tasks:
  driver: labels
  types: [Task, Feature, Bug, Epic]
priorities:
  - { name: high, rank: 80 }
  - { name: low, rank: 20 }
```

The labels driver creates `type:<name>` and `priority:<name>` labels when used.
Types come from `tasks.types`; priority names and ordering come from `priorities`
and their ranks. Native `option` mappings are unused. The existing configured
ready, waiting and backlog labels retain their meaning. Use `task-new` and
`task-edit` with `--type`, `--priority`, `--depends '#N'` and `--blocks '#N'`.
Dependencies and hierarchy live in the issue's managed metadata, with issue
identities retained and dependency closure reobserved before admission. Preserve
that managed block when editing requirements. No native types or fields are queried.

## Start standalone roles in Orca

Run `i247 startup --config PATH` through the installed launcher from a live
Orca chat. Use `--ade orca` when explicitly planning from another caller.
The selected YAML supplies role topology, profiles and schedules. Startup
reads local workspaces, chats and installation bindings. Follow its guidance
to open or verify an ordinary Chat for each role without an enabled portable
work prompt. Orca evaluates the configured provider against the host's chat
and model capabilities. If launch-time model selection is unavailable, inspect
the effective options of an existing native chat in the project workspace.
A model choice in the catalog is separate from the chat's confirmed selection.
Keep the same config and explicit ADE when retrying.

An enabled `backend: ade` prompt uses a Workspace Automation in Orca.
Start with a disabled automation and the discovery prompt. Verify **Open in
→ Chat** and **Reuse session** on the saved automation before using **Run
now**. Inspect the same automation and run history if the result is lost.
Check that the completed run names the automation, workspace and native chat.
Startup verifies that chat's confirmed model and settings before offering
`state bind`. Keep the timer disabled while a setting is pending. Where
startup offers the fenced repair, follow it one setting at a time. Use an
authorized harmless discovery check on the same disabled timer if Orca needs
a turn to confirm the setting. Verify the discovery prompt before Run now.
Run now bypasses the scheduled STOP precheck.

Follow the first-turn and counterpart handoffs, install the YAML prompt and
STOP precheck, then record the disabled timer with `schedule apply`. Enable the
same timer with owner authorization after readback. Check that a natural tick
has a distinct completed run ID and the same automation and chat IDs. After
restart, rerun startup to verify reuse of those IDs.

If the host refuses Chat + Reuse, keep that route disabled and continue setup
for other roles. A verified untimed chat can receive agent messages. A running
flow sensor can also wake the coordinator for covered events. Periodic role
passes require a verified timer.

Configured i247 digests keep their i247 route. Explicit Orca bot timers use
`schedule apply` with the verified bot chat binding. Use
`i247 startup --config PATH --ade orca --override-config-ade` only when
explicitly choosing to transfer supported hard backend bindings for this
invocation. Startup planning reads host state and prints actions for the
authorized operator.

## Prepare a local Orca pilot

The live comparison used Orca Desktop 1.4.311, local Codex chats and
the project's configured GitHub App. Register the Orca IDE CLI in Desktop
settings. On Linux use `orca-ide`. Check `orca-ide status --environment local
--json` and confirm the advertised caller is the intended live native chat.
Register each existing standalone role chat with the Orca placement input in
[ADE session bindings](interfaces.md#ade-session-bindings).

Before managed pilot writes, follow the supervising owner's approved scope.
Install the exact candidate with `i247 install-from-source` into a dedicated
runtime root and select it in each actual pilot shell. Verify the effective
config, launcher SHA, installation state, worktree and GitHub App identity.
Verify branch push identity separately. Retain both ADEs' issue and PR links,
exact tested SHA, Actions run, independent decisions and guarded delivery
receipts.

Both pilots completed the guarded workflow and delivery using the GitHub App.
[Orca issue #1111](https://github.com/maddevsio/i247/issues/1111) ·
[Orca PR #1114](https://github.com/maddevsio/i247/pull/1114) ·
[T3 issue #1112](https://github.com/maddevsio/i247/issues/1112) ·
[T3 PR #1115](https://github.com/maddevsio/i247/pull/1115).
See [Orca placement and messaging](coordinator-entry.md#orca-placement-and-messaging)
for the observed chat and terminal results.

## Verify profile onboarding in an isolated project

Use a disposable Git repository and separate i247 state for each ADE. Use a
verified candidate launcher and accounts and workspaces explicitly authorized
for the trial. Record the candidate SHA from `i247 version --format json` and
the ADE version alongside each result.

1. In a fresh project, run `i247 hello`, follow its `i247 setup` instruction,
   then run `i247 init --draft` at the target root. Preserve the draft for
   comparison. Run `i247 config check --config PATH --bindings --ade t3` or
   `--ade orca` against the draft. Record the exit code, resolved profiles and
   repository checks that completed. Use the reported repository evidence even
   when a role needs further confirmation. Obtain owner approval before applying
   the draft or starting roles.
2. In the prepared project, run `i247 hello`, then `i247 startup` from the
   native chat. Check the reported ADE, exact account or provider, effective
   model and effort, standalone session, and timer identity. Start Orca Chat +
   Reuse with a disabled timer and follow the reported discovery and readback
   steps. Confirm that a working pass and a natural tick reach the same chat.
3. Use an authorized trial issue to verify a delegated worker. Compare the
   generated dispatch with the host receipt, including the explicit parent,
   worker session and checkout. Check that the worker gains no standalone
   timer. Record placement and effective profile evidence separately.
4. Restart using the original store. Re-run startup and inspect the binding and
   schedule receipts. Record the before and after session and timer IDs and the
   counted create, update and enable calls. When effective settings are pending,
   verify the next safe action and continue checks for unaffected roles. Keep an
   uncertain timer disabled and reconcile its existing ID before retrying. With
   STOP active, confirm that inspection leaves bindings and timers unchanged.
5. Disable and remove trial timers through the same ADE after recording their
   final state. Close trial chats and remove only the disposable checkout and
   its separate state after collecting sanitized evidence.

Record live results per provider, host version and placement. Controlled tests
can establish command routing and decisions under the supplied host replies.
Record unavailable live combinations explicitly, including any provider whose
effective settings or scheduled delivery could not be verified.

The controlled regressions cover these observations. Write counts refer to
captured host calls in the indicated case.

| Scenario | Observed result | Timer writes |
| --- | --- | --- |
| Fresh T3 and Orca drafts with incomplete binding evidence | The selected branch is confirmed despite nonzero bindings exit. The same draft continues through setup, diagnostics, isolated state initialization and explicit profile approval. T3 identifies the signed-out supervisor and still projects the coordinator’s delegate. Orca retains the disabled Kimi timer awaiting effort confirmation and reuses the coordinator’s verified untimed chat. | 0 timer writes for either role. Orca records one coordinator binding and zero supervisor bindings. |
| T3 Claude alias and missing supervisor effort | The same `team-a` instance supplies quota, launch settings and schedule readback. The coordinator timer is created and verified after a lost response. Supervisor recovers on its original thread after effort confirmation. | Coordinator 1 create. Supervisor 0. Both 0 on replay and under STOP. |
| T3 Codex delegate with the default service tier | The launch target uses `reasoningEffort` and `serviceTier`. The task-scoped receipt retains the exact parent after reopening state. | None |
| Orca Kimi with delayed effort and Claude peer | The Kimi timer remains disabled. Claude binds while Kimi awaits evidence, and Kimi later binds to its original timer and session. | 0 create, edit or enable during inspection and binding. |
| Orca disabled create with lost response | Startup finds the same timer by ID before another create. The emitted Chat + Reuse repair separately distinguishes a host refusal from pending profile evidence. | 1 create, 0 edit or enable in the lost-response case. |
| Orca delegate with no effective model readback | The original dispatch, parent, worker and Git checkout are verified during assignment and again before a worker write. | None |

The T3 Claude scenario would fail if account selection compared `claude`
directly with the instance ID, or if the schedule required `reasoningEffort`
from a Claude thread that reports `effort`. The Orca timer cases would fail
if Chat + Reuse were restricted by provider name. The regression tests use
synthetic accounts and replies. Live subscription, host-version and operating
system coverage for the original reports still requires an authorized trial.
