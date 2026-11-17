# Start i247

If you are an agent asked to start i247: run `i247 start` and follow its
`next:` until it says done.

Run from the target repository root using the installed `i247` command.
`start` checks state and reports one next action; it never launches agents,
creates GitHub objects, merges PRs or starts a scheduler.

If no root config exists, follow `i247 init`. It detects the GitHub repository,
default branch, source language, publishing login and CI jobs, and renders the
commented standard topology. Confirm the preview to write `i247.yaml`, or use
`i247 init --defaults` for non-interactive initialization. Existing files are
never overwritten. Commit this config at the target repository root.

Review artifact language (default `en`), provider profiles and detected CI jobs.
Run `i247 config check` for offline validation; add `--project ID` for the native
Priority catalog check. Use a separate `--config PATH` for each project;
`--project ID` temporarily asserts that configuration's identity.
Personal repositories need the labels driver (#587); only native fields are
supported by the current runtime. Unknown capabilities remain blockers.

Prepare the bootstrap PR using [the onboarding reference](onboarding.md).
Its one-time merge belongs to the human OWNER. Keep the factory paused until
that merge and explicit scope authorization; configuration is not authority.

Then follow the handover issue, T3 coordinator prompt and `schedule loop` steps.
T3 owns agent execution. Record real thread IDs, never example placeholders.
Run the scheduler in a dedicated terminal or service. `done` reports observed
startup state, not continuous liveness or product acceptance.
