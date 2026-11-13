# Configured verification

Run `i247 verify --role implementer --session <actual-thread-id> --project example
--revision <full-sha> --check quality --checkout <expected-root>` with optional CONFIG.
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

## Real-process smoke tests

The four Make/tsx smoke tests in `tests/runtime-make.test.ts` and
`tests/bootstrap.test.ts` use an explicit 60-second per-test timeout and
30-second child-process timeouts. Starting Make and loading TypeScript can take
longer when several workers run `make check` on the same machine. This budget
allows several sequential spawns per scenario under parallel load while keeping
hung processes bounded. Unit tests retain
Vitest's default timeout; smoke scenarios, parallel execution and all quality
thresholds are unchanged.

To verify parallel-load resilience, prepare three separate copies of the same
revision with their own installed dependencies, then start `make check` in all
three at once. Keep separate logs and confirm that every process exits zero,
including coverage, duplication, dead-code and build gates.
