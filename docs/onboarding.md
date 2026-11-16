# From project X to a running factory

This guide uses **notetaker** (`maddevsio/notetaker`) as a worked example.
The paths, smoke issue/PR numbers and task content below are illustrative, not
claims about that repository's current setup. For practice, substitute a scratch
repository you own everywhere, including both repository fields in the YAML.
Do not run the write examples against notetaker without its owner's authorization.
All commands are existing factory commands; repository and T3 setup is manual.

## 1. Check prerequisites

Install and authenticate the tools in the [README prerequisites](../README.md#prerequisites).
From a clean factory checkout whose HEAD matches `origin/main`:

```sh
make -s setup
export PATH="$PWD/bin:$PATH"
gh auth status
node --version
npm --version
git --version
make --version
i247 help
```

Verify Claude Code and Codex authentication and available capacity, plus T3 access
to the target checkout. Provider observations are advisory; unknown capacity
stays unknown. Choose an absolute location for the reviewed config and runtime.
The examples use `/srv/factory/notetaker.yaml`, `/srv/projects/notetaker` and
`/srv/factory/runtime`; replace them with writable locations on your machine.

## 2. Prepare the target repository

In GitHub, confirm the target's default branch and write access:

```sh
gh repo view maddevsio/notetaker --json nameWithOwner,defaultBranchRef,viewerPermission
gh label list --repo maddevsio/notetaker
gh workflow list --repo maddevsio/notetaker
```

Use `main` in this guide only if it is the actual default. Through a reviewed
target-repository PR, add or reconcile:

- The factory [task issue template](../.github/ISSUE_TEMPLATE/task.md), retaining
  its four sections and sequential acceptance criteria. `task-new` inputs omit
  the template's front matter and comments.
- Labels `ready`, `waiting`, `backlog` and `needs-analysis`. Use native
  GitHub fields for priority, issue type, parent and dependencies, following the
  [label-versus-field rule](adr/archived/native-github-metadata.md). Create missing
  workflow labels in GitHub; labels alone do not approve scope or establish ownership.
- `docs/product.md` explaining the intended users, outcomes and boundaries, and
  `docs/architecture.md` explaining the implementation and quality commands.
- A real `make check` target and mandatory CI job named `check`. It must enforce
  the project's quality contract: 100% statement/branch/function/line coverage,
  zero duplicates and zero dead-code findings. Do not copy factory-specific build
  commands into a different stack without implementing equivalent checks.

Use the factory [workflow](../.github/workflows/check.yml) and
[manual CI contract](manual-ci.md) as references. A target workflow must support
`workflow_dispatch` inputs `expected_sha`, `candidate_short_sha`, `candidate_ref`
and `candidate_pr`, validate the candidate identity and run its real full gate.
The referenced factory workflow invokes factory scripts; copying that YAML alone
does not install those scripts in another project. Adapt the identity validation,
result reporting and build steps to the target, then prove discovery with
`ci-status` before claiming CI is connected. Keep feature CI explicitly dispatched;
configure main pushes separately. Bound job and setup/install step timeouts.

Use the [workflow source](../.github/workflows/check.yml) for runner
selection, required candidate inputs, timeouts and retention. Verify a runner is
available to the target; configured labels alone do not establish availability.
Exact-head CI uses configured required checks; optional jobs do not block them.

In GitHub branch protection/rulesets, require PRs and the actual `check` status on
the default branch; verify the rule applies and the runner can execute the job.
Merge the bootstrap PR through the repository's existing authorized process.

## 3. Write and validate project configuration

Save your factory configuration as `/srv/factory/notetaker.yaml`. Replace root,
`bodyWriter` (the authenticated publishing GitHub login), workflow, provider models
and smoke selectors with real values. `1` below means an existing readable issue
and PR selected by the operator, not a request to create them. For an empty
repository, use the repository-bootstrap PR and a real bootstrap issue; finish
these prerequisites before installing the runtime.

Start from the commented [factory configuration example](../examples/factory.yaml)
and [input schema](../src/config/config.ts). Set the real project
root, repository, publishing login, role profiles, context, independent decision
criteria and existing smoke selectors. Keep CONFIG and PROJECT consistent in
all commands below; the example paths here remain illustrative.


Map every `priorities[].option` to the exact option name in the target
organization's native Priority field (for example, `Urgent` rather than
`Critical`). List the options with:

```sh
gh api graphql -f query='query { organization(login:"YOUR_ORG") { issueFields(first:100) { nodes { ... on IssueFieldSingleSelect { name options { name } } } } } }'
i247 config check --config /srv/factory/notetaker.yaml --project notetaker
```

With `--project`, config check reads the native catalog online and reports the
available Priority options. Omit `--project` for offline configuration validation.

From the factory checkout, validate each role against the exact file:

```sh
i247 briefing --config /srv/factory/notetaker.yaml --project notetaker --role supervisor
i247 briefing --config /srv/factory/notetaker.yaml --project notetaker --role coordinator
i247 briefing --config /srv/factory/notetaker.yaml --project notetaker --role implementer
i247 briefing --config /srv/factory/notetaker.yaml --project notetaker --role reviewer
i247 briefing --config /srv/factory/notetaker.yaml --project notetaker --role acceptor
```

Context may set `entry` (read first), `directory` (further context on demand),
both, or neither, alongside named documents. Paths must exist relative to the
project root; entry and named documents are files, directory is a directory.
Briefing lists entry, directory, then named documents without inlining contents.

Check the printed root, language, context and route. Briefing validates config;
it does not prove credentials, workflow availability, capacity or ownership.
Run the configured local gate (`make quick` for `ci.localCheck: quick`,
otherwise `make check`) in the project root before pushing. CI runs `make check`
on the exact SHA. Report the local result for that SHA. On CI failure, inspect
the brief, fix the problem, rerun the configured local gate and push.
The two decision criteria must name matching task outcomes; keep reviewer and
acceptor independent from the author and coordinator. Store approved operating
instructions in `operatingRules`, with source and expiry, rather than private chat
memory. Factory and project `policy` overrides follow the
[configuration precedence](configuration.md).
For multiple targets use [two-target.yaml](../examples/two-target.yaml).

## 4. Install the verified runtime

From clean factory main, with the smoke issue/PR selected above:

```sh
i247 harness-install --config /srv/factory/notetaker.yaml --ref origin/main --runtime /srv/factory/runtime
/srv/factory/runtime/bin/i247 briefing --config /srv/factory/notetaker.yaml --project notetaker --role coordinator
```

Installation clones a release, installs locked dependencies, runs read-only smoke
and activates `current` only on success. Missing smoke selectors refuse activation.
Smoke's unavailable provider quotas stay unknown. See [runtime details](harness-runtime.md)
for isolation, comparison and recovery. Explicit updates use the same selectors:

```sh
i247 harness-update --config /srv/factory/notetaker.yaml --ref origin/main --runtime /srv/factory/runtime
```

Before dispatching tasks, the coordinator bootstraps every configured task, issue
and PR state label (including `needs-update`, `changes-requested` and
`in-acceptance`). Repeating this command is safe:

```sh
/srv/factory/runtime/bin/i247 config labels --config /srv/factory/notetaker.yaml --project notetaker --role coordinator --session "$T3CODE_THREAD_ID"
```

Delivery warns with a label creation command if a configured base label is later
deleted; branch cleanup and dependent promotion still proceed.

No automatic update follows a merge. Preserve release/state directories and use
the verified runtime for live verbs. Development branches must never publish to
live issues. Checkout-bound worker verbs pass `--checkout /absolute/worker-worktree`
to the runtime; see [write commands](task-verbs.md).

## 5. Configure T3

In T3, create a project rooted at `/srv/projects/notetaker`. Configure and verify
the models/effort from the YAML: coordinator Claude Opus medium; implementer
Codex high; independent reviewer and acceptor Codex medium. Use the exact model
IDs above only if available to your account; otherwise choose supported models
explicitly and update the reviewed config to match. YAML does not configure T3
or launch agents. T3 owns conversations, execution and schedules.

Open the coordinator dialog in that project. Record its actual T3 thread ID as
the coordinator session, never `operator` or a guessed alias. The owner must
explicitly authorize task scope and delivery authority. Optional
`deliveryAuthority` config is described in [factory.yaml](../examples/factory.yaml);
do not copy another project's supervisor thread or authority.

## Adopt existing issues after bootstrap

The dispatcher/coordinator adopts existing target issues after bootstrap, before
assigning them. Reconcile their body with the factory task template and choose
the configured priority and enabled native issue type, then run:

```sh
/srv/factory/runtime/bin/i247 task-edit --config /srv/factory/notetaker.yaml --project notetaker --role coordinator --session "$T3CODE_THREAD_ID" --issue 50 --type Task --priority medium --state auto
```

The first edit creates managed metadata and sets the native type and Priority.
`--priority` names a configured policy whose `option` maps to the native option.
Only the supervisor may move an issue already in backlog with `--state auto`.
Board's adoption hint supplies the next command for issues with no type or metadata.

## 6. Create the first approved tasks

Give the coordinator a bounded owner-approved task. For example, save this input
as `/srv/factory/first-task.md` (adapt it to real product requirements):

```markdown
## Problem / goal
Notetaker users need to understand how to run the application locally.

## In scope
- Document the verified installation and launch sequence in README.

## Out of scope
- Application behavior changes and new dependencies.

## Acceptance criteria
- [ ] **AC-01** — A fresh user follows README to launch the app and sees the documented result.
- [ ] **AC-02** — make check and CI check green on the head SHA; independent review.
```

In the coordinator's trusted session, dry-run first, then publish:

```sh
/srv/factory/runtime/bin/i247 task-new --state auto --config /srv/factory/notetaker.yaml --project notetaker --role coordinator --session "$T3CODE_THREAD_ID" --title 'Document local launch' --input-file /srv/factory/first-task.md --priority medium --dry-run
/srv/factory/runtime/bin/i247 task-new --state auto --config /srv/factory/notetaker.yaml --project notetaker --role coordinator --session "$T3CODE_THREAD_ID" --title 'Document local launch' --input-file /srv/factory/first-task.md --priority medium
```

Built-in priorities (higher ranks go first):

<!-- defaults:start projects.*.priorities -->
- `projects.*.priorities`: `[{"name":"critical","rank":100,"urgentMessages":true,"blocksOtherDeliveries":true,"ciPrecedence":true,"useCapacityReserve":true},{"name":"high","rank":80},{"name":"medium","rank":50},{"name":"low","rank":20}]`
<!-- defaults:end -->

Ready task creation requires an explicit `--priority`; there is no task priority default.

Read [priority ranking and admission](task-verbs.md) before choosing a configured
priority; the [configuration schema](../src/config/config.ts)
lists accepted fields and defaults.

If your T3 environment does not expose `T3CODE_THREAD_ID`, replace it with the
actual caller thread ID. Inspect GitHub after an uncertain creation; retry the
same request explicitly. Read the returned issue with `task-status` before assignment.
For epics, create a scoped parent task, then small children with `--parent '#N'`;
use `--depends '#N,#M'` for real prerequisites and optionally `--blocks '#N'`.
References must exist in the target repository. Auto state is `ready` with closed
dependencies, otherwise `waiting`; `task-ready` recomputes dependencies later.
Use `--state backlog` for unapproved future work. Only supervisor can promote backlog
with `task-edit --state auto`; see [creation/editing](interfaces.md#creating-tasks).
Do not assign a broad epic as though all children were one implementation change.

## Start the supervisor thread

Alongside the coordinator, open a separate T3 supervisor dialog using the
`supervisor` profile: Claude / `claude-opus-5-5` in both examples. Select its
configured effort/options when present. Start it with:

```text
Act as the supervising agent for --project notetaker, --config /srv/factory/notetaker.yaml.
Use --role supervisor and your actual T3 thread ID as SESSION on writes.
Read the runtime principles and run:
/srv/factory/runtime/bin/i247 briefing --config /srv/factory/notetaker.yaml --project notetaker --role supervisor
Oversee the factory and discuss product/technical questions with the human owner.
Make scope/priority decisions only within delegated authority, file tasks/findings,
curate ADRs and relay owner decisions to the coordinator.
Do not merge PRs, launch specialists past the coordinator or do routine coordinator work.
```

Record this dialog's actual thread ID in `projects.notetaker.supervisor.threadId`
for the existing coordinator question channel. Set `deliveryAuthority` separately
only when the owner delegates that authority and scope. Start/resume the coordinator
with its own briefing; it routes routine work and specialists. Supervisor briefing
lists board, capacity, task-new/task-edit and finding. Decision curation uses reviewed
repository changes; no decision authoring command exists yet.

## 7. Launch the coordinator

Paste this into the configured coordinator dialog after substituting your paths
and recording actual scope approval. The five-minute cadence is an explicit
operator choice in this prompt, not a factory default:

```text
Act as notetaker coordinator. --config /srv/factory/notetaker.yaml,
--project notetaker. Use only /srv/factory/runtime/current for live commands.
Use --role coordinator and your actual T3 thread ID as SESSION on writes.
Start and resume with:
/srv/factory/runtime/bin/i247 handover --config /srv/factory/notetaker.yaml --project notetaker --role coordinator --session "$T3CODE_THREAD_ID"
/srv/factory/runtime/bin/i247 briefing --config /srv/factory/notetaker.yaml --project notetaker --role coordinator
Read the returned route and the factory docs/coordinator-entry.md,
docs/worker-protocol.md and docs/task-verbs.md in the runtime.
Reconcile board, actual assignments, pending publications and PR facts first.
Work only on owner-approved GitHub scope; ask supervisor for missing product decisions.
Follow the coordinator briefing for specialist launch method, thread identity and human contact policy.
Coordinator: claude-opus-5-5 medium; implementer: gpt-6.1-sol high;
reviewer and acceptor: gpt-6.1-sol medium, independently assigned.
Use task-assign with TARGET_ROLE and actual TARGET_SESSION, then follow the
returned alias for the specialist title. Verify task-status ownership before work.
One writer per conflicting checkout/file set/PR body; release before reassignment.
Route: assign -> task-start -> implement -> quality gates -> push/PR -> exact-SHA
CI -> task-impl -> independent review -> independent product acceptance ->
authorized guarded deliver -> verify merge/closure -> specialist task-cleanup.
No coordinator-authored specialist evidence; use supported publishers.
Create one T3-owned recurring five-minute tick for this dialog while work is
active; retain its ID, reuse it on resume, and disable it on explicit stop.
Every reply/tick: reconcile, advance ready independent work within known
capacity, record each wait's owner/dependency/trigger, then yield. No local loop.
Report to owner: issue, owner, PR/head, CI/review/acceptance, blocker, next trigger.
When the ready queue is empty, report remaining waits and stop dispatching;
disable the tick for idle shutdown. Resume only on a task/event or owner request,
starting with handover and briefing and reusing the recorded schedule as needed.
```

Start one bounded assignment first. With `N` replaced by the returned issue number
and the implementer's real session selected by T3, the coordinator uses:

```sh
/srv/factory/runtime/bin/i247 task-status --config /srv/factory/notetaker.yaml --project notetaker --issue N --format json
/srv/factory/runtime/bin/i247 task-assign --config /srv/factory/notetaker.yaml --project notetaker --role coordinator --session "$T3CODE_THREAD_ID" --issue N --target-role implementer --target-session actual-worker-thread-id
```

Confirm owner/session readback; assignment alone does not prove execution started.
Explicitly inventory conflicting resources before assigning. For a clean PR behind
its base, `merge-result` freshness leaves the branch unchanged: guarded `deliver`
obtains current-base CI on a factory merge-result ref for its selected candidate;
unchanged-head `task-impl`, review and acceptance remain valid. On `pr_conflicts`
(or a behind head with `head-contains-base` freshness), the implementer merges
`origin/<base>`, resolves conflicts, reruns CI and republishes `task-impl`; reviewers
and acceptors narrowly re-check any decisions that cannot carry over (see
[worker protocol](worker-protocol.md)). Board ancestry remains unknown. Unknown
mergeability requires another observation before delivery; it never authorizes a merge.

## 8. Supervise and resume

- Inspect `board`, `task-status --issue N`, `pr-status --pr N --issue N` and
  `ci-status --sha full-head-sha --pr N --ref feature-branch` through the runtime, always
  with this CONFIG/PROJECT. Read JSON for full facts; exit 0 alone is not green CI.
- Reuse exact-head green CI, wait for a pending run, and dispatch the returned
  suggestion once only when authorized. Inspect failures before explicit retries.
  A changed candidate requires current evidence; see [manual CI](manual-ci.md).
- Check ownership, revision and independent decisions before delivery. Use
  `deliver` through the runtime with trusted coordinator identity; never bypass
  guards with a direct merge. Verify merge and close only completed scope.
- For factory defects, coordinator/supervisor uses `finding` with `CLASS`, `TITLE`
  and `INPUT` containing Evidence, Impact, Immediate correction, Permanent fix.
  See [finding lifecycle](task-verbs.md); finding publication does not fix a defect.
- On refusal inspect state. A wait for another publisher means its owner must
  finish/retry; do not overwrite or reassign an active writer. Preserve receipts
  and retry uncertain operations explicitly. Unknown is never success.
- On an empty ready queue, distinguish completed work from waiting dependencies,
  blocked owners and unknown observations. Record the next trigger, stop dispatch
  and disable the idle tick. Resume from `handover` then `briefing`, not chat memory.

## Follow-up ideas: manual work today

These are proposals for the coordinator to reconcile and file as `backlog`, not
new commands or work authorized by this guide:

- A repository-readiness checklist/validator for template, labels, product context,
  branch protection, CI identity contract, check names and runner availability.
- A reviewed configuration starter that collects real roots, writer login,
  independent decision criteria and valid smoke issue/PR selectors.
- A target CI adaptation guide/example for non-factory stacks, including exact-SHA
  dispatch validation and structured results; runner setup still needs an operator.
- A T3 setup checklist for project registration, model/effort matching, session
  discovery, specialist routing and schedule creation/idle shutdown/recovery.
- A first-task rehearsal in a scratch repository: fresh agent follows this guide,
  creates one approved task and obtains a verified coordinator assignment; record
  every remaining gap before declaring onboarding accepted.
- A scope/authority handoff checklist so approval, backlog promotion and delivery
  authorization are durable rather than inferred from chat history.

## Project architecture decisions

Set `projects.<id>.decisions` to a catalog path relative to the project root
(see [schema defaults](configuration.md#generated-schema-defaults)). Copy this repository's `docs/adr/template.md` and `tags.json`,
and create `active/` and `archived/` directories and a static README of naming
and supersession rules. Keep project issue URLs and evidence in the template.
The vocabulary in `tags.json` is shared by decision tags and task area labels:
`area:cli` matches tag `cli` (bare vocabulary labels also match). Unknown areas
match nothing; matching is exact, without semantic search.

Use the project's configured selector with each command:

```sh
i247 adr list --project example --tag cli --status accepted
i247 adr show decision-title --project example
i247 adr new --project example --title 'Decision title' --tags cli,verification
i247 adr supersede prior-decision replacement-decision --project example
i247 adr check --project example
```

`new` copies the local template and derives the id from the title, refusing a
slug that already exists in either directory. Edit the decision and evidence
before committing. There is no committed index; `list` reads the current catalog.
`supersede` requires two active decisions, records both links and archives the old
record. Keep one writer per conflicting decision; distinct additions share no
mutable file. All commands support `--format json`.
Add `i247 adr check --config /path/to/factory.yaml --project example` to the
project's own `make check`. The validator checks metadata, vocabulary, body,
status directories and references against the real catalog, including other repositories'
GitHub issue URLs.

`task-status --issue N` and `briefing --role implementer --issue N` show matching
active decision ids and titles only. Reviewer and acceptor briefings accept the same
issue selector. Without a task, briefing does not load a decision list. Open individual
records with `adr show` when needed. Projects without a catalog have no matches.

Use `i247 config reference --format text|md|html` for a compact schema-derived
reference, and `i247 config show` for effective operational values. Use
`i247 <verb> --help` / `--schema` for current command inputs. No generated
reference documents are committed or generated during delivery.

## Repositories without native task fields

Choose `projects.<project>.tasks.driver: labels` for a personal repository or an
organization without GitHub issue types and the native Priority field. Keep
`native` (the default) when those organization definitions are available. Changing
drivers does not migrate existing tasks.

```yaml
projects:
  example:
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
