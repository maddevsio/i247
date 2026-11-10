# Legacy workflow verification and transferable contracts

The approved new pilot uses GitHub as its sole durable production truth. This
change repairs legacy SQLite in-flight production and implements its requested
local verification command. It does not establish pilot readiness, add a GitHub
adapter, mirror new pilot tasks into SQLite, migrate history or delete records.

## Work-cycle freshness

`Task.workCycle`, `Assignment.workCycle` and `Evidence.workCycle` are integers.
Legacy records with absent cycle fields mean cycle 1. Entering a stage whose
configured role has `work.submit` increments the cycle; ordinary forward
implementation/review/acceptance stages share the same cycle. Stop/resume ends
assignment ownership but preserves cycle and evidence validity. Historical
evidence survives both rework and revision changes.

`evidenceReadiness(task, { requires })` in `src/domain/readiness.ts` is a pure
read projection. It returns missing/nonpassing kinds from the latest evidence
of each required kind matching **both exact current revision and work cycle**.
It normalizes legacy fields without mutating input. `Factory.readiness(task,
transitionName)` supplies configured requirements; `advanceTask` uses that same
path. Consumers must also respect stopped state, configured transitions and
optimistic version checks. A ready projection alone grants no authority.

Ownership requires an active assignment matching task, stage, actor role/session
and cycle. Current-cycle work must exist before checks, review or acceptance can
be recorded. The reviewer is independent of the work author; the acceptor is
independent of the author and latest current reviewer. Latest failed evidence
supersedes an earlier passing result of that kind.

The original built `dist/main.js`, against a temporary SQLite DB, reproduced
`create → work/check → review → acceptance → rework → submit → approve → finish`
at the same revision with no new claims/evidence and reached `done`. The patched
build rejects the first `submit` after rework. The committed same-SHA lifecycle
regression covers all four fresh evidence kinds, restart, independence, latest
rejection, preserved history and unchanged-cycle stop/resume.

## Configured local execution

A trusted project configuration may define an allowlist:

```yaml
verification:
  quality:
    target: check
    timeoutMs: 1200000
```

`check.run` accepts `taskId`, `revision`, `check` (allowlist key) and `checkout`.
Only `make --no-print-directory TARGET` runs: target names are validated
identifiers, configuration controls them, and input cannot supply a command,
arguments or environment. Target execution strips external-inclusion and recursive Make control variables
(`MAKEFILES`, `MAKE`, `MAKE_COMMAND`, `MAKEFLAGS`, `MFLAGS`, `MAKEOVERRIDES`,
`GNUMAKEFLAGS`, `MAKELEVEL`)
and factory selectors (`CONFIG`, `DB`, `ROLE`, `SESSION`, `TASK`, `REVISION`,
`CHECK`, `CHECKOUT`, `PROJECT`) so the outer bootstrap cannot override nested
project Make behavior; other operator environment, such as the CI binding choice,
is preserved. Runtime capability and assignment ownership are
checked before creating an attempt. The coordinator cannot receive `check.run`.

After submitting exact-revision work, run:

```sh
make verify CONFIG=examples/factory.yaml DB=/absolute/legacy.sqlite \
  ROLE=implementer SESSION=owned-session TASK=task-id \
  REVISION=full-commit-sha CHECK=quality CHECKOUT=/absolute/project-root
```

The Make entry builds runtime files with diagnostics on stderr, emits one JSON
attempt on stdout, and fails when verification fails. CLI commands use the same
role-bound tool. The expected checkout must resolve to the configured project
root and Git top level, with exact full HEAD and a clean index/worktree including
untracked files. Both HEAD and cleanliness are checked before and after execution.
Ignored build output is permitted. Dirty trees and revision changes are failures,
even if the command exits zero. Git inspection failures also fail verification.

An attempt is committed to SQLite as `running` before the external command.
Execution uses the configured timeout (1–1,200,000 ms), SIGKILL on timeout/output
overflow, and a 65,536-byte capture limit per stream. Evidence retains at most
8,192 characters per output stream and 1,024 error characters, exit code, signal,
command, checkout and observed before/after revisions. These bounds concern the
invoked local process and captured output; this is not an OS process sandbox.

Completion rechecks actor, assignment, current revision and cycle. A concurrent
stop, reassignment, revision change or rework cannot attach stale check evidence.
The durable result remains inspectable and nonpassing. Same-context failed runs
append failing check evidence, so a previous pass cannot keep readiness green.
Runner evidence has server-selected `source: runner` and
`verificationAttemptId` fields as well as bounded detail. Declaration tools reject
these caller-supplied fields; legacy absent source means declaration. Consumers
can cross-reference the durable attempt instead of trusting text in a command.

A crash can leave a `running` attempt with an unknown external outcome. It is
never passing evidence. An explicit retry creates a new attempt; the service
neither resumes an OS process nor promises exactly-once external execution.
`check.record` remains a compatible specialist declaration and is labelled as
such by its tool description: it executes nothing and does not authenticate its
command. The demo's declarations remain explicitly labelled fixtures. Real gate
completion is recorded by running the project's configured `quality` target on
the final committed SHA, not by relabelling test-fixture commands as project CI.

The runner accepts the narrow `beginVerification`/`finishVerification` lifecycle
contract; its source imports Factory only as a type and performs no SQLite calls.
The separate GitHub pilot owner can reuse the exact-SHA/cycle/latest-kind rules,
independence requirements and configured verifier inputs/results while sourcing
canonical task facts from GitHub. No SQLite dependency is part of that contract.


Independent review rejected revision `40aef136d122fc80b2180d9fc50344bc838a45b0`
(task cycle1): inherited `MAKEFILES` loaded an outside-checkout Makefile with
`SHELL := /bin/true`, turning a real failing recipe into a false passing result
without changing the checked Git tree. The narrow audit also reproduced masked
recursive checks through inherited `MAKE` and `MAKE_COMMAND`. These controls are
now stripped before execution. Real temporary Git/SQLite regressions require
both clean and polluted environments to retain exit2, failing check evidence and
missing-check readiness. This is a Make invocation boundary, not a general
claim that every possible project environment variable is untrusted or sanitized.
