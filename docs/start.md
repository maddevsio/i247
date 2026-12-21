# Start i247

If you are an agent asked to start i247, run `i247 hello` and follow its
onboarding steps to prepare the target for approval.

Run from the target repository root using the installed `i247` command.
`hello` guides setup without writing or launching agents. Run `i247 diagnostics`
to inspect readiness and find the first blocker; it is also read-only.

If no root config exists, run `i247 init --draft` from the target root. It
prints a commented configuration with the standard topology and detected
GitHub repository, default branch when present, source language, publishing
login and CI jobs. Keep the draft in scratch space with the target-relative
paths intact. For an existing installation, start from its current config.

Use the existing project commands, delivery rules and labels. Check the actual
default branch, scoped agent instructions, workflow inputs and repository rules.
Treat detected workflow and job names as suggestions. For conditional CI, verify
that the required aggregate check fails when any selected required job fails.
Use that verified check in both `requiredChecks` and `ciSource.requiredJobs`.
Verify exact-candidate dispatch and SHA validation. Prepare a minimal adapter if
the existing workflow needs one.

Review artifact language (default `en`) and use the host profile catalog to
identify candidates allowed for each role. Run
`i247 config check --config PATH --bindings` on the draft or current
configuration to verify [external bindings](interfaces.md#configuration-validation).
Run `i247 config check` for offline validation. Use the binding results to
verify any proposed profile replacement and keep unknown quota visible as a
caveat. Continue checking profiles if the repository has no first commit.

For optional thread context observation, identify the local T3 telemetry database,
verify it is readable and compatible, and set
`sensors.thread-observation.threadObservation.contextSourcePath` in that
installation's configuration file:

```yaml
sensors:
  thread-observation:
    threadObservation:
      contextSourcePath: /path/to/local/telemetry.sqlite
```

Use the actual database path on your machine. Leave the setting unset if you
do not use this telemetry. Thread context is reported as unknown when the
source is absent or incompatible.

`init` defaults personal repositories to `tasks.driver: labels` and
organization repositories to `tasks.driver: native`. Use the labels driver if
native fields are unavailable, and check the priority mappings in diagnostics.

Prepare reversible changes in a scratch checkout. If the existing setup passes
verification as-is, report the result and skip the PR. For a recoverable
preflight refusal, reproduce it, test a supported fix and continue unaffected
work. For a material policy conflict, report the missing contract or refusal,
what still works and the smallest supported remedy or decision.

Show the owner the complete draft, bootstrap diff or file-by-file preview,
binding results, caveats and pending writes. Include any missing labels and
the observed source SHA for a proposed delivery branch. Ask once for approval
of the combined plan and allow the owner to adjust selections. After approval,
apply the agreed root `i247.yaml`, create only the agreed branches,
and commit the approved configuration in the bootstrap PR. Rerun
`i247 config check --bindings` on the resulting configuration and report
the outcome. Follow the [onboarding reference](onboarding.md) for the remaining
checks. The one-time bootstrap merge belongs to the human OWNER. Keep the factory paused until
that merge and explicit scope authorization; configuration is not authority.

Then follow the T3 coordinator prompt and `schedule loop` steps. After binding
the authorized coordinator session and before the first task, provision the
configured labels from the verified launcher:

```sh
i247 config labels --config PATH --role ROLE --session ACTUAL_SESSION
```

Use the selected config and the coordinator role with `github.update`. Substitute
its actual session ID, then rerun `i247 config check --config PATH --bindings`.
T3 owns agent execution. Record real thread IDs, never example placeholders.
Run the scheduler in a dedicated terminal or service. `done` reports observed
startup state, not continuous liveness or product acceptance.
