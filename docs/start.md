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

Review artifact language (default `en`), provider profiles and detected CI jobs.
Run `i247 config check` for offline validation; add `--native` for the native
Priority catalog check. Use `--config PATH` to select an installation explicitly.
For optional thread context observation, identify the local T3 telemetry database and
verify it is readable and compatible before setting
`sensors.thread-observation.threadObservation.contextSourcePath` for that installation.
Do not copy another host’s path; an absent or incompatible source remains unknown.

`init` defaults personal repositories to `tasks.driver: labels` and
organization repositories to `tasks.driver: native`. Use the labels driver if
native fields are unavailable, and check the priority mappings in diagnostics.

Prepare the bootstrap PR using [the onboarding reference](onboarding.md).
Its one-time merge belongs to the human OWNER. Keep the factory paused until
that merge and explicit scope authorization; configuration is not authority.

Then follow the handover issue, T3 coordinator prompt and `schedule loop` steps.
T3 owns agent execution. Record real thread IDs, never example placeholders.
Run the scheduler in a dedicated terminal or service. `done` reports observed
startup state, not continuous liveness or product acceptance.
