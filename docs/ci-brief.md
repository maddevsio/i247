# Generated check results

Issue39 adds one dependency-free result model (`src/check-result.ts`) and shared
brief/Markdown formatter. This replaces Vitest's isolated Actions summary with
one summary of identity, installation and every ordered required gate. Tests are
run with explicit default/JSON reporters and no child `GITHUB_STEP_SUMMARY`.
The existing required Actions job remains `check`.

`make ci-status SHA=<full-sha> REF=<branch>` keeps the native JSON fields and
optional `next` unchanged in meaning, adding `brief`. `pr-check` adds `ciBrief`.
These are read-only observations: neither dispatches nor reruns anything. An
explicit operator can execute the returned separate command; it includes short
SHA/ref inputs derived from full candidate identity. PR checks also supply the
actual PR number. CI validates all supplied inputs before installation. GitHub's
run-name expression cannot slice SHA, so automatic main pushes show `main` and
full SHA; manually dispatched candidates show PR/ref and short SHA. Both summaries
show the exact full SHA and run attempt.

The version1 result records expected stage names, ordered stage outcomes,
durations, optional metrics, bounded diagnostics and evidence links. Stage exit
status determines passed/failed; a pre-execution record remains unknown if the
process is interrupted. After failure, unexecuted gate commands are skipped.
Summary fills stages omitted by early identity/install failures with unknown.
Reports never turn an exit failure into success. Missing metrics are explicitly
unavailable. Old workspace metric files are removed before gate execution.
The gate sequence derives from the existing package `check` script; no second
independent quality policy is maintained.

The workflow uses `make ci-check PHASE=identity|install|gates|summary` with the
Node22 built-in type stripper; it works before npm dependencies exist. Summary
runs under `always()`, including identity/install failure, and reads the same
structured record as Make. It retains `ci-result-<run>-<attempt>` and command-log
artifacts for seven days. Only tests, coverage and JSCPD machine JSON supply
counts. Raw output supplies a bounded failure diagnostic only. No log text is
used as a gate-success signal.

The observer checks native SHA/workflow/job/current-attempt identity first. Its
optional report download is bounded by subprocess timeout/output and a 1 MiB JSON
limit, validates schema plus exact tested SHA/run/attempt, and removes temporary
files. Absent, stale or malformed reports produce an explicit unavailable
message and native failed-step fallback when present. Pending native attempts
remain pending even if their report already passed. Native stale/unavailable
observations never expose a passing brief. Existing older green workflow runs
remain reusable under the existing native gate, while their added brief honestly
marks missing structured evidence unknown. Native gate semantics are preserved.

The reusable formatter is not a workflow engine, watcher or database. The
integrated cache workflow retains its mandatory locked installation, content-only cache,
lock-hash verification and success-marker handling. Its install shell supplies
`NPM_CONFIG_CACHE` and `NPM_CONFIG_PREFER_OFFLINE` to the single instrumented
`npm ci`; it clears the old marker first, verifies the lock hash afterward, and
records a new marker only after both succeed. Conditional cloud restore/save
and scenario artifacts retain their existing policies.
Hosted verification belongs to the integration owner; synthetic examples and
local checks do not claim a hosted result.
