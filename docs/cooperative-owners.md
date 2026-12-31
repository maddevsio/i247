# Two cooperative owners on one repository

Use one trusted config and installation store per owner. Each config points to
the same repository and delivery target. The label prefix is a cooperative
routing convention. GitHub permissions still govern who can write. Simultaneous
external relabeling can race an observation and a write.

Copy the bootstrap config on each machine, then merge the following overrides
into the corresponding config sections.

| Setting | Machine A | Machine B |
| --- | --- | --- |
| `root` | `/srv/factory-alpha/repo` | `/srv/factory-beta/repo` |
| `state.directory` | `.state/alpha` | `.state/beta` |
| `tasks.driver` | `labels` | `labels` |
| `policy.labelPrefix` | `alpha:` | `beta:` |
| `githubReadiness.repository` | `example-org/example-repo` | `example-org/example-repo` |
| `delivery.targetBranch` | `dev` | `dev` |

Use distinct prefixes regardless of case. Every cooperating writer must opt in
before the repository is shared. With the option omitted, existing label names
stay in effect. There is no automatic migration.

Run the read-only check and initialize configured labels explicitly for each
installation. Set `CONFIG` to that installation's absolute config path.

```sh
i247 config check --config "$CONFIG"
i247 config labels --config "$CONFIG" --role "$ROLE" --session "$SESSION"
i247 board --config "$CONFIG"
i247 task-status --config "$CONFIG" --issue 11
```

Both configs must use the same logical ready, waiting and backlog names. With
logical `ready`, apply `alpha:ready` or `beta:ready` to route an issue.
With logical `i247:ready`, apply `alpha:i247:ready` or
`beta:i247:ready`. Leave the normal trusted approval and dependency checks in
place. For the labels driver, add the scoped type and priority labels separately.

Only Alpha should see an issue with `alpha:ready`, `alpha:type:Bug` and
`alpha:priority:high` as ready. Only Beta should see an issue with
`beta:backlog` and `beta:type:Task`, as backlog. Type, priority and free-form
labels alone provide no route. An issue with both ready labels requires operator
reconciliation.

The routing portion of the two boards should resemble the following.

```text
Alpha   #11  priority: high    alpha:ready, alpha:type:Bug
Beta    #12  priority: medium  beta:backlog, beta:type:Task
```

Use the assignment, start, publication, review and delivery commands from each
installation's briefing. Open the PR through `pr-create` from the assigned
worker branch so the installation can retain the association before CI or
publication. A PR must close exactly one same-repository issue. The existing
body-writer and independent decision requirements still apply.

## Verify the operator digest in the controlled walkthrough

The [two-owner assignment fixture](../tests/task/assignment-verbs.labels.isolated.test.ts)
uses one simulated repository with Alpha issue #11 and Beta issue #12.
Both are ready and each installation has an available implementer slot during
the digest observation. The fixture runs the built-in flow sensor and renders
the coordinator digest for each config. Alpha's digest shows
“1 ready unassigned (#11)” and the prompt to check write conflicts before
assignment. Beta's shows the same prompt for #12. Each digest omits the
other installation's issue. The fixture verifies read-only GitHub calls and
renders the messages without sending them.

## Restart, handoff and base freshness

Keep each installation's store across restarts. Compare the active assignment
in its local state with the issue's scoped `i247-active` marker before
resuming. The scoped `i247-managed` marker retains routing independently of
admission. If marker readback fails, reobserve the issue and retry the same
operation with the original config and store.

For handoff, stop the original owner’s work first. If `alpha:i247-active` and
`beta:ready` coexist, both installations refuse ownership changes, including
Alpha’s release.

1. Have an authorized operator remove the premature Beta routing label on
   GitHub. Restore exclusive Alpha routing while retaining Alpha’s active
   marker and original local assignment evidence.
2. Run `task-release` using Alpha’s original config and store. Verify that the
   assignment is inactive locally and `alpha:i247-active` is gone on GitHub.
   Recover the original store before releasing if the assignment evidence is
   unavailable.
3. Explicitly replace Alpha’s routing and task labels with Beta’s labels while
   preserving user labels. Apply fresh trusted READY approval under Beta’s
   policy where configured. Beta then obtains its own assignment, review and
   CI evidence.

CI occupancy remains repository-wide. A queued Beta run counts toward the
runner limit when Alpha evaluates priority admission. Scoped configurations
disable automatic run cancellation and retry, even when the precedence policy
would otherwise displace queued work. Each delivery uses the live target.
After Alpha moves the base from B0 to B1, Beta must obtain current evidence
for its own candidate on B1 before merging.

For a closed issue with a recorded delivery, repeat the same `deliver`
command with the original owner, issue and PR to recover deferred cleanup.
The command checks exclusive routing and the merged PR against the stored head.
It leaves CI, the merge and the active marker alone. A reopened issue needs
a new delivery candidate.

For migration or rollback, drain active work and reconcile unfinished receipts
first. Stop both installations, inventory their labels and preserve their
stores. Apply the new routing labels explicitly, then start the intended
writers with the matching configs. To return to unscoped names, first drain the
scoped writers and prepare the unscoped labels for the single intended owner.
