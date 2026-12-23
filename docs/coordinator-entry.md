# Coordinator entry

On the first turn in a standalone chat, read the full startup briefing before acting.
The launch prompt from `i247 diagnostics --config PATH` supplies the command for the configured role.
For a chat opened manually, use the corresponding command:

```sh
i247 briefing --config PATH --role coordinator --section startup
i247 briefing --config PATH --role supervisor --section startup
```

Read every required section and follow its context pointers. If a section needs
a separate read, use `--section 'startup:<exact heading>'` with the same selectors.
Keep the selected configuration consistent for handover and board.

For an Orca standalone chat, use the first-turn command from
`i247 startup --config PATH` after the actual chat is bound. From another
caller, select `--ade orca` to plan against the local Orca runtime.
It names the launcher, config, role and session. Read the full startup
briefing and verify your binding and the counterpart's backend and session
with `state status --format json` against that config. Resolve any mismatch
before working. Recurring prompts use compact briefing with the same config.
See [Orca startup](onboarding.md#start-standalone-roles-in-orca).

### Optional startup report

Set `startupReport: true` in the factory YAML to show report instructions after
the full startup briefing. Create a JSON file with `sectionsRead` containing the
exact headings you read and, for assigned work, `assignmentId` from
`task-status`. Add `--issue N` when reporting for assigned work.

```sh
i247 briefing --config PATH --role coordinator --session ACTUAL_THREAD \
  --check-startup report.json
```

The check compares the required headings, registered session, and current
assignment when scoped to an issue. A delegate needs a registered task
placement and a current assignment. The report is a self-attestation and the
check returns a read-only result. It neither opens a workflow nor gates startup.

Read the configured intake, then `i247 task-status --issue N --format json`.
Create tasks only through `i247 task-new`; see [creation inputs](interfaces.md#creating-tasks).
Reconcile intake, owners and merged/closed PRs; specialists implement, analyse, review and accept.
Assign bounded work with inputs, outputs, resources, owner, checkpoint and next trigger.
For a delegate, record the actual child session, parent thread and issue from the T3
launch. Register that task placement with `i247 state bind`, then assign the actual
child using `i247 task-assign`. If already assigned and start-blocked, follow
`i247 task-status` to observe or register the missing placement. The assigned
worker publishes `i247 task-start` after both prerequisites are confirmed.
Assignment output shows the configured role profile and the advisory selection
from the ordered capacity candidates. Read the actual execution profile from
the T3 launch receipt.
Keep one writer per conflicting resource, including PR bodies; release before replacement.
Read durable owner references before sending. Never revive stopped or superseded workers.
Use supported publishers; route missing commands to an owner, without manual body edits.
T3 replies are primary. Inspect and reuse the existing owner-bound alarm on resume;
follow configured cadence and ownership, and disable it on explicit stop. No local loop.
On a worker reply, a tick or a direct OWNER instruction, reconcile current state and choose the next permitted action. Dispatch ready independent work within known capacity and yield when waiting. If review repeatedly returns on a disputed requirement, clarify it with SUP or OWNER before dispatching another revision.

Send the agreed clarification directly to the current implementer. Record it with
`task-edit` and have that implementer run `task-reconcile` and publish a result for
the reconciled requirements. For the next independent decision, use
`task-assign --format json` and pass its candidate requirements snapshot, PR and
published SHA to the assigned role. Ask that role to verify the current issue
and PR head from its own detached worktree before deciding. If the CLI refuses
the answer format, ask the same reviewer to correct the submission. The
applicable candidate CI can still be used.
Relay a newly observed throttle notice from capacity, board or briefing to the supervisor in one line; notify does not restrict work.
Keep unknown capacity unknown. Record an owner, dependency and trigger for each wait.
Persist fact links, T3 owners and alarm ID/state. Merge only authorized exact-SHA candidates
with independent decisions and green gates;
verify merge and close only completed issue scope. Supervisor owns product/scope decisions.

After the startup briefing, and after refreshing the briefing on compaction, run `i247 handover read
--role coordinator --session <actual-thread-id>`. Then run `i247 board`
for open tasks and next actions. Handover reads latest records; add `--inventory`
only when the full ownership/publication inventory is needed.
Private agent memory is not a source of factory rules. Record material facts as
supported decisions or comments; there is no off-record handover section.

See the [configuration schema](../src/config/config.ts) for
operatingRules fields. Briefing filters rules by caller role; handover shows
coordinator rules. Closed expiry issues mark rules expired with removal guidance;
unavailable observations remain unknown. Remove expired entries through reviewed
configuration changes.

Pick the next ready task in board order: configured priority, dependency readiness,
then age. Coordinator briefing includes the same board. Change priority through
`i247 task-edit ... --state <auto|backlog> --priority <configured-name>`, choosing
`backlog` for parked tasks or `auto` to recompute readiness, so it survives a coordinator
restart; chat messages do not change task priority.

Run long commands such as `i247 deliver` directly; do not hide them behind `| tail`.
Delivery prints each phase start and its elapsed time on stderr, followed by a
summary of total time and GitHub calls, writes and points. Stdout retains the
command result (including JSON). Unknown counters are reported as unknown.
On failure, the active phase and total are marked failed; retry using the
command's existing guidance. Compare exact revisions and delivery conditions
before attributing a timing difference to a code change.

## Communication on ticks

After first startup, recurring ticks use the compact `i247 briefing --role coordinator` for the
current [communication rules](principles.md#communication) and channel languages.
They must not carry copied rule text.

## Tool cancellation

The factory briefing installs the thread-send recovery hook for every role and
output format. For its bounded retry procedure, read the `communicationWorkaround`
field (text: `communication_workaround`) from `i247 briefing`; decision briefings
include the same field inline. Initial sends require a stable clientRequestId. A failed original send without
an ID must not be retried; report delivery unknown. Preserve the complete
original request for an eligible retry, including
message, destination, mode and clientRequestId. Never reuse a key for edited text.
Successful transport delivery does not prove the recipient acted on the message.

The [decision](adr/active/contain-interrupted-thread-sends-at-the-briefing-boundary.md)
records the boundary and limitations. The
[historical incident report](https://github.com/maddevsio/i247/blob/e7f77fd44c1d577319284d8563e2e5b580b1e32c/docs/incidents/355-thread-send-cancellation.md)
contains the timeline, tool IDs and reproduction recipe.
This hook is agent-executed guidance, not a host-level exception interceptor:
T3 owns the tool transport. Explicit owner stop/pause remains binding and takes
precedence over recovery. No exactly-once external execution is claimed.

### Implementer capacity

Before each primary assignment, read the flow sensor and confirm that
`freeSlots` is positive. At zero, leave the next unassigned issue in READY.
If slots are unknown, resolve the observation before assigning. Read the
sensor again after an assignment so the next decision reflects the updated
board. Use one coordinator writer for this sequence. The primary assignment writer checks the current open-task inventory against
`tasks.maxActive` before writing. Cooperating processes on the same host
serialize the check and write through the repository writer lock. Writers on
different hosts can both observe a free slot before either publishes, so keep
one active coordinator writer per repository.

## Orca placement and messaging

Set `ORCA_CLI` as described in the [Orca setup instructions](../README.md).

For a native chat, read `"$ORCA_CLI" agent show "$SESSION" --environment local
--json` and bind the observed chat with `i247 state bind` using the Orca
placement input in [ADE session bindings](interfaces.md#ade-session-bindings). For a
supervised worker, reconcile the original launch with:

```sh
"$ORCA_CLI" orchestration dispatch-show --task "$TASK" --full --environment local --json
"$ORCA_CLI" orchestration worker-show --dispatch "$DISPATCH" --full --environment local --json
```

For a configuration notice, `i247 config apply` targets the registered native
chat of the sole delivery owner using `"$ORCA_CLI" agent send "$SESSION" "$TEXT"
--environment local --json`. Under the announcement result, inspect admission,
turn and request ID independently. A repeat apply observes the saved
request with `"$ORCA_CLI" agent wait "$REQUEST" --timeout 1 --environment local
--json`. A queued notice can outlast the current invocation. A superseded
receipt is historical evidence. If admission is unknown and no ID was saved,
reconcile with the chat owner and the original invocation records. An explicit
operator retry requires proven refusal before admission and correction of its
cause. A rejected accepted card is still an admitted message. In the native Orca
check, `i247 config apply` and subsequent observations retained the same saved
request through its own successful turn without resending.

Terminal messaging is an explicit operator action. Immediately before sending,
read `i247 task-status --issue "$ISSUE" --format json` and the dispatch and
worker receipts above. Require the current active assignment, exact task,
dispatch, parent and assignee IDs, `dispatch.status: dispatched` and a worker
observation with `status: live`, `exactWorker: true` and `addressable: true`.
Confirm that the bound native terminal is idle and active, then use:

```sh
"$ORCA_CLI" orchestration send --to "dispatch:$DISPATCH" --subject "$SUBJECT" --body "$TEXT" --delivery immediate --environment local --json
```

The immediate send was accepted for the exact active, idle terminal, and that
terminal acknowledged it. A busy terminal refused the immediate send. Reconcile
busy, held, settled or unknown targets with the assignment owner before any
further send. Keep this route manual and require immediate delivery. The default
queue can reopen a dispatch that settles between observation and send.
