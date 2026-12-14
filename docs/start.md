# Start i247

If you are an agent asked to start i247: run `i247 hello` and follow its
`next:` to set up the target.

Run from the target repository root using the installed `i247` command.
`hello` guides setup without writing or launching agents. Run `i247 diagnostics`
to inspect readiness and find the first blocker; it is also read-only.

If no root config exists, follow `i247 init`. It detects the GitHub repository,
default branch, source language, publishing login and CI jobs, and renders the
commented standard topology. Confirm the preview to write `i247.yaml`, or use
`i247 init --defaults` for non-interactive initialization. Existing files are
never overwritten. Commit this config at the target repository root.

Use the existing project commands, delivery rules and labels. Check the actual
default branch, scoped agent instructions, workflow inputs and repository rules.
Treat detected workflow and job names as suggestions. For conditional CI, verify
that the required aggregate check fails when any selected required job fails.
Use that verified check in both `requiredChecks` and `ciSource.requiredJobs`.
Verify exact-candidate dispatch and SHA validation. Prepare a minimal adapter if
the existing workflow needs one.

Review artifact language (default `en`) and verify available provider profiles.
Run `i247 config check` for offline validation and add `--bindings` to
confirm [external bindings](interfaces.md#configuration-validation).
Use `--config PATH` to select an installation explicitly.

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

Show the owner the bootstrap diff or a file-by-file preview with reasons. Open
the PR only after the owner confirms the proposal. Follow the
[onboarding reference](onboarding.md) for the remaining checks.
Its one-time merge belongs to the human OWNER. Keep the factory paused until
that merge and explicit scope authorization; configuration is not authority.

Then follow the T3 coordinator prompt and `schedule loop` steps.
T3 owns agent execution. Record real thread IDs, never example placeholders.
Run the scheduler in a dedicated terminal or service. `done` reports observed
startup state, not continuous liveness or product acceptance.
