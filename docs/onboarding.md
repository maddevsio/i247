# From project X to a running factory

This guide uses **notetaker** (`maddevsio/notetaker`) as a worked example.
The paths, smoke issue/PR numbers and task content below are illustrative, not
claims about that repository's current setup. For practice, substitute a scratch
repository you own everywhere, including both repository fields in the YAML.
Do not run the write examples against notetaker without its owner's authorization.
All commands are existing factory commands; repository and T3 setup is manual.

## 1. Check prerequisites

Install and authenticate the tools in the [README prerequisites](../README.md#prerequisites-and-quick-start).
From a clean factory checkout whose HEAD matches `origin/main`:

```sh
make -s setup
gh auth status
node --version
npm --version
git --version
make --version
flock --version
make -s help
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
- Labels `ready`, `waiting`, `backlog`, `needs-analysis` and a `priority:<name>`
  label for each configured priority (default: `priority:high`, `priority:medium`,
  `priority:low`). Create missing labels in GitHub; labels alone do not approve
  scope or establish ownership.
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

Use the runner-selection expression from [manual CI](manual-ci.md) in the target
workflow: `runs-on: ${{ fromJSON(vars.CI_RUNS_ON || '["ubuntu-latest"]') }}`.
Without `CI_RUNS_ON`, it selects GitHub-hosted `ubuntu-latest`. To use an available
self-hosted runner, set the target repository variable to its JSON label array,
for example `["linux","fleet-ci"]`. Those labels do not imply a runner exists
for your repository; verify availability before selecting them.
Exact-head CI evidence uses
only configured `requiredChecks`; optional queued, skipped or cancelled jobs do
not block a successful required `check`.

In GitHub branch protection/rulesets, require PRs and the actual `check` status on
the default branch; verify the rule applies and the runner can execute the job.
Merge the bootstrap PR through the repository's existing authorized process.

## 3. Write and validate project configuration

Save this annotated YAML as `/srv/factory/notetaker.yaml`. Replace root,
`bodyWriter` (the authenticated publishing GitHub login), workflow, provider models
and smoke selectors with real values. `1` below means an existing readable issue
and PR selected by the operator, not a request to create them. For an empty
repository, use the repository-bootstrap PR and a real bootstrap issue; finish
these prerequisites before installing the runtime.

```yaml
version: 1
harnessSmoke:
  - project: notetaker
    config: notetaker.yaml # Relative to this file; same config for smoke.
    issue: 1             # Replace with an existing target issue.
    pr: 1                # Replace with an existing target PR.
projects:
  notetaker:             # PROJECT selector, independent of repository name.
    root: /srv/projects/notetaker # Relative roots resolve against this YAML.
    language: en         # Issues, PRs, commits and docs use this language.
    priorities: [high, medium, low] # Ordered; first is task-new's default.
    context:
      entry: README.md
      directory: docs
      product: docs/product.md
      architecture: docs/architecture.md
    verification:
      quality: { target: check, timeoutMs: 1200000 }
    operatingRules:
      - id: scope-boundary
        text: "Work only on owner-approved GitHub tasks; ask supervisor about scope changes."
        appliesTo: [coordinator, implementer, reviewer, acceptor]
        until: null      # Permanent; temporary rules name their expiry issue.
        source: "Project owner onboarding decision"
    githubReadiness:
      repository: maddevsio/notetaker
      bodyWriter: your-github-login
      requiredChecks: [check]
      ciSource:
        repository: maddevsio/notetaker
        workflow: check.yml # Filename, not workflow display name.
        requiredJobs: [check]
      decisions:
        review:
          roles: [reviewer]
          criterion: TASK-REVIEW
          marker: Review
          verdicts: { positive: approve, negative: changes }
          required: all
          kind: agent
          guidance: code-review
        acceptance:
          roles: [acceptor]
          criterion: TASK-ACCEPTANCE
          marker: Acceptance
          verdicts: { positive: accept, negative: reject }
          required: all
          kind: agent
          guidance: product
      taskDefaults:
        scopeLabel: Issue-scoped delivery with independent decisions
        outcomes:
          - { id: TASK-RESULT, meaning: Owner result for exact candidate, source: result, next: Publish task-result }
          - { id: TASK-CHECK, meaning: Exact candidate passes CI, source: ci, next: Observe ci-status }
          - { id: TASK-REVIEW, meaning: Independent review, source: review, next: Assign reviewer }
          - { id: TASK-ACCEPTANCE, meaning: Independent product acceptance, source: decision, next: Assign acceptor }
profiles:
  supervisor: { provider: claude, model: claude-opus-5-5 }
  coordinator: { provider: claude, model: claude-opus-5-5, effort: medium }
  implementation: { provider: codex, model: gpt-6.1-sol, effort: high }
  decision: { provider: codex, model: gpt-6.1-sol, effort: medium }
roles:
  supervisor: { profile: supervisor, permissions: [github.update, capacity.snapshot] }
  coordinator: { profile: coordinator, permissions: [github.update, capacity.snapshot] }
  implementer: { profile: implementation, permissions: [github.update, verification.run, work.submit] }
  reviewer: { profile: decision, permissions: [github.decision, review.record] }
  acceptor: { profile: decision, permissions: [github.decision, acceptance.record] }
topology:
  coordinator: coordinator
  observers: []
```

From the factory checkout, validate each role against the exact file:

```sh
make -s briefing CONFIG=/srv/factory/notetaker.yaml PROJECT=notetaker ROLE=coordinator
make -s briefing CONFIG=/srv/factory/notetaker.yaml PROJECT=notetaker ROLE=implementer
make -s briefing CONFIG=/srv/factory/notetaker.yaml PROJECT=notetaker ROLE=reviewer
make -s briefing CONFIG=/srv/factory/notetaker.yaml PROJECT=notetaker ROLE=acceptor
```

Context may set `entry` (read first), `directory` (further context on demand),
both, or neither, alongside named documents. Paths must exist relative to the
project root; entry and named documents are files, directory is a directory.
Briefing lists entry, directory, then named documents without inlining contents.

Check the printed root, language, context and route. Briefing validates config;
it does not prove credentials, workflow availability, capacity or ownership.
Use `make check` as the single verification command: run it locally in the
project root before pushing; CI runs the same command on the exact SHA. Report
the local result for that SHA. On CI failure, inspect the brief, fix the problem,
run `make check` and push.
The two decision criteria must name matching task outcomes; keep reviewer and
acceptor independent from the author and coordinator. Store approved operating
instructions in `operatingRules`, with source and expiry, rather than private chat
memory. TODO(#174): reconcile policy placement after the config policy work lands.
For multiple targets use [two-target.yaml](../examples/two-target.yaml).

## 4. Install the verified runtime

From clean factory main, with the smoke issue/PR selected above:

```sh
make -s harness-install CONFIG=/srv/factory/notetaker.yaml REF=origin/main HARNESS_RUNTIME=/srv/factory/runtime
make -s -C /srv/factory/runtime/current briefing CONFIG=/srv/factory/notetaker.yaml PROJECT=notetaker ROLE=coordinator
```

Installation clones a release, installs locked dependencies, runs read-only smoke
and activates `current` only on success. Missing smoke selectors refuse activation.
Smoke's unavailable provider quotas stay unknown. See [runtime details](harness-runtime.md)
for isolation, comparison and recovery. Explicit updates use the same selectors:

```sh
make -s harness-update CONFIG=/srv/factory/notetaker.yaml REF=origin/main HARNESS_RUNTIME=/srv/factory/runtime
```

No automatic update follows a merge. Preserve release/state directories and use
the verified runtime for live verbs. Development branches must never publish to
live issues. Checkout-bound worker verbs pass `CHECKOUT=/absolute/worker-worktree`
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
make -s -C /srv/factory/runtime/current task-new CONFIG=/srv/factory/notetaker.yaml PROJECT=notetaker ROLE=coordinator SESSION="$T3CODE_THREAD_ID" TITLE='Document local launch' INPUT=/srv/factory/first-task.md PRIORITY=medium DRY_RUN=1
make -s -C /srv/factory/runtime/current task-new CONFIG=/srv/factory/notetaker.yaml PROJECT=notetaker ROLE=coordinator SESSION="$T3CODE_THREAD_ID" TITLE='Document local launch' INPUT=/srv/factory/first-task.md PRIORITY=medium
```

`projects.<id>.priorities` is a nonempty ordered list of unique lowercase
identifiers, defaulting to `[high, medium, low]`. `task-new PRIORITY=<name>`
selects a configured name; omission selects the first. Unknown values refuse
before writing. `task-edit PRIORITY=<name>` replaces all priority labels with the
selected label while preserving unrelated labels; omission preserves priorities.
Board and coordinator briefing order ready tasks by configured priority, then
satisfied dependencies before blocked/unknown dependencies, then oldest issue
number first. Missing or unrecognized labels show as `unprioritized` after the
configured priorities; multiple legacy labels use the first configured match.
Non-ready rows retain their positions. Delivery queue priorities are configured
separately. See [task priorities](configuration.md#task-priorities).

If your T3 environment does not expose `T3CODE_THREAD_ID`, replace it with the
actual caller thread ID. Inspect GitHub after an uncertain creation; retry the
same request explicitly. Read the returned issue with `task-status` before assignment.
For epics, create a scoped parent task, then small children with `PARENT='#N'`;
use `DEPENDS='#N,#M'` for real prerequisites and optionally `BLOCKS='#N'`.
References must exist in the target repository. Auto state is `ready` with closed
dependencies, otherwise `waiting`; `task-ready` recomputes dependencies later.
Use `STATE=backlog` for unapproved future work. Only supervisor can promote backlog
with `task-edit STATE=auto`; see [creation/editing](interfaces.md#creating-tasks).
Do not assign a broad epic as though all children were one implementation change.

## Start the supervisor thread

Alongside the coordinator, open a separate T3 supervisor dialog using the
`supervisor` profile: Claude / `claude-opus-5-5` in both examples. Select its
configured effort/options when present. Start it with:

```text
Act as the supervising agent for PROJECT=notetaker, CONFIG=/srv/factory/notetaker.yaml.
Use ROLE=supervisor and your actual T3 thread ID as SESSION on writes.
Read the runtime principles and run:
make -s -C /srv/factory/runtime/current briefing CONFIG=/srv/factory/notetaker.yaml PROJECT=notetaker ROLE=supervisor
Oversee the factory and discuss product/technical questions with the human owner.
Make scope/priority decisions only within delegated authority, file tasks/findings,
curate ADRs and relay owner decisions to the coordinator.
Do not merge PRs, launch specialists past the coordinator or do routine coordinator work.
```

Record this dialog's actual thread ID in `projects.notetaker.supervisor.threadId`
for the existing coordinator question channel. Set `deliveryAuthority` separately
only when the owner delegates that authority and scope. Start/resume the coordinator
with its own briefing; it routes routine work and specialists. Supervisor briefing
lists board, capacity, task-new/task-edit and finding. ADR curation uses reviewed
repository changes; no ADR authoring command exists yet.

## 7. Launch the coordinator

Paste this into the configured coordinator dialog after substituting your paths
and recording actual scope approval. The five-minute cadence is an explicit
operator choice in this prompt, not a factory default:

```text
Act as notetaker coordinator. CONFIG=/srv/factory/notetaker.yaml,
PROJECT=notetaker. Use only /srv/factory/runtime/current for live commands.
Use ROLE=coordinator and your actual T3 thread ID as SESSION on writes.
Start and resume with:
make -s -C /srv/factory/runtime/current handover CONFIG=/srv/factory/notetaker.yaml PROJECT=notetaker ROLE=coordinator SESSION="$T3CODE_THREAD_ID"
make -s -C /srv/factory/runtime/current briefing CONFIG=/srv/factory/notetaker.yaml PROJECT=notetaker ROLE=coordinator
Read the returned route and the factory docs/coordinator-entry.md,
docs/worker-protocol.md and docs/task-verbs.md in the runtime.
Reconcile board, actual assignments, pending publications and PR facts first.
Work only on owner-approved GitHub scope; ask supervisor for missing product decisions.
Use independent top-level T3 specialist dialogs with direct user contact.
Coordinator: claude-opus-5-5 medium; implementer: gpt-6.1-sol high;
reviewer and acceptor: gpt-6.1-sol medium, independently assigned.
Use task-assign with TARGET_ROLE and actual TARGET_SESSION, then follow the
returned alias for the specialist title. Verify task-status ownership before work.
One writer per conflicting checkout/file set/PR body; release before reassignment.
Route: assign -> task-start -> implement -> quality gates -> push/PR -> exact-SHA
CI -> task-result -> independent review -> independent product acceptance ->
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
make -s -C /srv/factory/runtime/current task-status CONFIG=/srv/factory/notetaker.yaml PROJECT=notetaker ISSUE=N FORMAT=json
make -s -C /srv/factory/runtime/current task-assign CONFIG=/srv/factory/notetaker.yaml PROJECT=notetaker ROLE=coordinator SESSION="$T3CODE_THREAD_ID" ISSUE=N TARGET_ROLE=implementer TARGET_SESSION=actual-worker-thread-id
```

Confirm owner/session readback; assignment alone does not prove execution started.
Explicitly inventory conflicting resources before assigning. For an existing PR,
`task-status`, `pr-status` and `board` report observed merge conflicts or a head
behind its base and route integration to the implementer: merge `origin/<base>`,
resolve conflicts, rerun CI and publish `task-result`. Unknown mergeability asks
for another observation before delivery; it never authorizes a merge.

## 8. Supervise and resume

- Inspect `board`, `task-status ISSUE=N`, `pr-status PR=N ISSUE=N` and
  `ci-status SHA=full-head-sha PR=N REF=feature-branch` through the runtime, always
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
