# Configured verification

Run `make verify ROLE=implementer SESSION=<actual-thread-id> PROJECT=sample
REVISION=<full-sha> CHECK=quality CHECKOUT=<expected-root>` with optional CONFIG.
The role must hold the internal verification permission; startup identity never
comes from operation payload fields. The named check resolves through trusted
project configuration. Callers cannot supply shell commands or target arguments.

The runner requires the expected real Git root, clean worktree and exact HEAD
before and after the configured Make target. Execution has the configured timeout,
fixed output bounds and inherited Make control variables removed. Nonzero exits,
spawn failures, signals, stale revisions or changed worktrees cannot pass.

Stdout is a JSON result with command, checkout, before/after revisions, exit code,
signal, error and bounded output. A failed result also fails the CLI command.
Retain the actual output/log and publish references through the existing owned
GitHub progress operation; the runner does not create a local evidence database
or assert GitHub ownership or acceptance. Independent review and acceptance still
require their own assigned exact-revision/current-cycle decisions.
