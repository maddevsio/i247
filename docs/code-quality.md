# Code structure and reports

`make check` enforces Oxlint's built-in structure rules on source and tests:

| Rule | Limit |
| --- | --- |
| `complexity` | 15 per function |
| `max-lines-per-function` | 60 |
| `max-depth` | 4 |
| `max-lines` | 300 per file |

The two length rules skip blank lines and comments. There are no suppressions or
per-file overrides. Extract responsibilities into modules and move their tests
with them. Shared test fixtures retain controlled filesystem, process and clock
boundaries. The gate also requires 100% statements, branches, functions and lines
coverage, zero duplicates, zero dead-code findings and a successful build.

`make health` runs the existing jscpd dependency with `--dashboard` on the repository using
`.jscpd.json`, then `--complexity` on `src`. It prints the health score and complexity ranking and
writes JSON/Markdown reports under `dist/code-quality/`. CI appends the console
report to its summary and retains the report files with the check log. `make check`
runs the same reports through `healthgate`. The owner's decision of 2026-11-13
(#316) makes overall health and complexity informational. The summary still lists
every file above CX 50; responsibility reasons are not required.

The gate enforces exactly four absolute blocking counts in
`contracts/health-baseline.json`: clone count, cloned lines, dead-code finding
count and dead-code lines. Each ceiling may only decrease or stay equal relative
to the candidate's main ancestor; missing history refuses the gate. Scores,
shares and percentages are informational. Main `40172ec` seeds the counts at
0 / 0 / 0 / 0 respectively with the same declared entry points. Historical overall/complexity contracts contain
no raw-count ceilings; the new contract is introduced once, then ratchets.

The dead-code configuration declares the actual external launchers in
`deadCode.entry`: Decision checking, CI phases, GitHub authentication preflight,
health reports, dependency installation, quick checks and reference generation.
Their callers live in package scripts, Make or shell launchers. Per-verb
`src/commands/*/entry.ts` modules are dynamic entry roots: the CLI discovers and
loads every command directory at startup. The analyzer cannot resolve the variable
import path, so this declaration describes the runtime loading boundary; all
transitive imports and finding categories remain checked. The lint gate
requires these registration-only entry modules to export nothing (including
types and re-exports), so the dynamic root cannot hide unused exports. Helpers
with exports belong in ordinary imported modules. Transitive
imports remain analyzed; no finding category, export check or source path is
excluded. Main archives and candidates use the same entry declarations.

Conformance adds three external entry roots: `vitest.conformance.config.ts` is
loaded by `npm run conformance`; `tests/fixtures/conformance/transport.mjs` and `process.mjs`
are copied into disposable PATH directories by the test runner and executed as
recorded GitHub, Git, npm and runtime-smoke process boundaries. Their imports and
entry exports remain analyzed.

The health script collects the dashboard and gate-scope duplicate JSON reports
without applying a percentage threshold; `healthgate` validates and enforces all four blocking counts.
Repository-wide duplicate and dead-code scans remain separate required checks
with zero findings. A PR that breaks any count ceiling fixes it in that PR:
no exceptions, debt or relaxed ceilings. To tighten after a pass, lower the
appropriate count ceilings to their measured values, then run `make check`.

The #273 pass on `a30a3d3` changed health 79.4 → 81.2 and complexity
73.7 → 79.6 after integrating main `c48034b` (including #281). It separated CI result
parsing/rendering, decision policy/receipts, publication facts, Markdown comment
masking, mutation receipt/retry responsibilities and capacity freshness. Original exports and
behavior remain compatible. The former aggregate floors and dense-file reason requirement were replaced by
the owner's per-dimension decision in #316.

## Shared scanner configuration

All three scripts use `.jscpd.json` for paths, duplicate tuning and dead-code entry declarations, with a separate `--output` directory per run. Health duplicate counts use exactly the duplicate gate paths, tuning and semantic classification.

The OWNER's simplified #747 policy uses the scanner's native `ignorePattern`
for ordinary single-line static import statements, including type-only imports.
These lines are omitted from duplicate token matching before clones are formed.
There is no preparser, source projection or post-match filter. Original source
files, locations, scanner paths and numeric thresholds remain unchanged.

This is deliberately a line-based heuristic: an import-shaped line inside a
multiline test template may also match; multiline imports and import attributes
are not covered. Dynamic imports and `require` do not match the configured
pattern. Non-import function headers and bodies remain in the scanner input.
All resulting findings are blocking. The original JSON report supplies the
same clone/line counts to the gate, health and check-execution metrics.

This exception affects duplicate matching only. Unused imports, declarations
and exports remain subject to the unchanged dead-code gate and lint rules.
Existing declaration/import-ordering rules remain in force; this policy adds
no style exceptions. The owning controlled scanner regression verifies that
identical import blocks with distinct following functions pass, repeated
non-import bodies fail with original source locations, and unused imports,
declarations and exports in the same fixture fail the actual dead-code command.

Health and `make deadcode` scan the whole repository with
`.jscpd.json`, including tests and entry exports, across unused files,
exports, symbols, imports and members. Health reads its score, dead-code finding
count and dead lines from one dashboard report (`jscpd-dashboard.json`); it does
not run a second dead-code analysis. Zero gate findings therefore mean 0% dead
code in the health headline. The detailed complexity ranking and raw duplicate
counts use the duplicate gate scope; complexity scans `src`.

Previously, the source-only health scan omitted callers in tests and external
entry points, reporting dead code despite a clean repository gate (#534).
The shared scope fixes the misleading score without changing gate configuration
or thresholds.

## Responsibility boundaries

The original command entry points retain their signatures. The principal splits
in #167 are:

| Entry point | Extracted responsibilities |
| --- | --- |
| `github-update.ts` | Input schemas, mutation preparation, ownership, progress, decisions and publication; body migration/write helpers retain persistence and readback |
| `src/pr/status.ts` | Native evidence, outcome rows, readiness, Markdown and guarded publication |
| `src/task/verbs.ts` | Assignment, worker and delivery families; shared context, receipt, operation and publication boundaries |
| `cli.ts` | Input parsing, admission, read commands, execution, CI and delivery queue; GitHub command parsing/publication stay beside their owners |
| `ci.ts` | API observations, run selection, verdicts and evidence |
| `deliver-queue.ts` | Context, selection, candidate observation and readiness |
| `bootstrap.ts` | Project context and role guidance |

Tests follow these boundaries with common fixtures for shared transport and state.
Task hierarchy and priority now use native GitHub fields; see
[native metadata](native-metadata.md).

The organisation gate runs in both `make quick` and `make check`. It requires
source domains to live below `src/`, with `src/main.ts` as the sole top-level
file, and limits each source and test directory to 64 immediate files. A source filename drops its
containing directory's prefix, so the board action lives at `src/board/action.ts`.
The published manual CI verifier at `src/ci/ci-identity.ts` and the hosted
workflow entry point at `src/ci/ci-runner-main.ts` retain their established paths.
T3 and Orca host and native schedule adapters live in `src/ade/t3/` and `src/ade/orca/`. Shared schedule apply routing and prior-backend retirement checks live in `src/schedules/`.

Tests mirror source paths. For example, `tests/board/pagination.isolated.test.ts`
owns `src/board/pagination.ts`, and `pagination.error.isolated.test.ts` would name a
variant of the same owner. Shared
helpers and data live in `tests/fixtures/`. Every test must name an existing owner under `src/` or `tools/`; fixture helpers are counted toward their directory's file limit too.

Work receipt migrations live under `src/state/work-migrations/` and use the
`0001-purpose.ts` filename format. The receipt exporter creates a fresh database
and executes the single checkpoint schema in `0001-checkpoint.ts`. The
organisation gate checks that registration, and hosted CI compares published
migration files with `origin/main`.

`make lint` enforces import direction for `github`, `config` and `output`.
Transport depends on shared model and platform code, config may also use
transport, and output may also use config. Domain report and publication
adapters live above these layers. See the
[repository structure lint decision](adr/active/lint-repository-structure.md).
Runtime source may not use relative literal imports into the repository
`tools/` directory. Tools and tests can import runtime modules. The project
uses no import-path aliases. Introducing an alias or a computed repository
module path requires preserving the same boundary.

## Local and hosted checks

Every ordinary Vitest file declares its mode in its name. Use
`*.isolated.test.ts` for a fresh module environment or `*.non-isolated.test.ts`
for a shared worker. Vitest refuses missing or conflicting markers. Conformance
files use the existing `cli.conformance` naming and dedicated configuration.

Every finished change must pass `make check`: lint with type checking, tests with
100% statements, branches, functions and lines coverage, zero JSCPD duplicates,
zero dead-code findings, and build. Do not weaken thresholds or add suppressions.
GitHub Actions must pass `check` for the exact candidate SHA.

Run `make lint-fix` locally to apply ordinary Oxlint fixes. The check reports
violations without editing files.

Local Oxlint plugins live in `lint-plugins/`. Vitest exercises their rules and
includes the plugin implementations in coverage. The lint and duplication gates
scan the same directory.

Oxlint limits complexity to 15, function length to 60, nesting depth to 4 and
module length to 300 for source and tests; blank lines and comments do not count
toward length. `make health` prints source health and complexity with the files driving the score.
`make check` enforces four committed blocking-count ceilings (clones, cloned lines,
dead-code findings and dead-code lines); the baseline may only tighten. Health
and complexity scores are informational. See [code structure and reports](code-quality.md)
for the rule boundaries and the dead-code analysis scope.

Vitest runs locally and in CI, including `make check`, default to one
quarter of the available CPUs, rounded down with a minimum of one worker. Set
`VITEST_MAX_WORKERS` to override this cap; runs print the selected value in one
line. The cap is defined only in `vitest.config.ts`. The hosted unit step explicitly
sets three workers on public GitHub-hosted Ubuntu and two on private runners;
other phases retain the default.
Forks remain the default because executable/runtime tests require process-level
working-directory changes. See the [suite review](test-suite-review.md) for
measurements.

## Test behavior and boundaries

Tests call owning functions or the CLI with controlled process, filesystem and
clock boundaries. Cover real behavior and observed failures, not hypothetical
scenarios. Avoid real Make/build/network except minimal Make wiring smoke.
Mocks exercise real decisions; never add a parallel test-only implementation.
Do not add coverage ignores, unused exports, test-only production facades,
scanner suppressions or evade scan scope to satisfy the gates.

## Repository HOL Guard

The Check workflow requires HOL Guard for every candidate, including selective
checks and delivered trees. It accepts a previous Check result only when the
sanitized artifact names the same Git tree, scanner pin and policy and its
exact originating run attempt succeeded. Otherwise it scans the current tree.
The aggregate Check requires a verified HOL verdict even on a delivered-tree
short-pass.

Run `make hol` with Node.js 22, Python 3.12 (including venv and pip), Git, tar
and curl. The TypeScript wrapper runs directly with Node, without npm install. Runtime
installation needs access to GitHub and PyPI for the pinned action lock and
hash-verified wheels. The scanner itself runs offline in an isolated
environment. The selected Git commit supplies the tracked snapshot, while the
current checkout supplies the gate implementation. Local changes are outside
the scan. Select the original baseline with
`make hol HOL_REF=b6a4c67dccc50176436b8676b520729a4bdf1cc3`.

The catalog threshold is 75. This repository requires 100/100 and zero Critical
or High findings. The report must contain every category and check from the
pinned repository profile with consistent points and finding counts. The Check summary contains the revision, tree, version, score,
severity counts and safe locations. Raw scanner output stays in the temporary
workspace and the gate publishes only sanitized evidence. These tools are for
this repository's development checks.

## Coverage publication

The advisory Check jobs run in order on main pushes in this repository:
`check → coverage → coverage-report`. The required Check and HOL gate run
before publication. The publication jobs are skipped on dev and dispatch runs.

The `coverage` job verifies Cobertura against the checked-out tree before uploading
to GitHub Code Quality. Full runs use their own attempt and delivered-tree reuse
uses the exact source attempt recorded by Check. The Node 22 verifier and its
locked XML parser are repository tooling. The parser accepts Vitest's Cobertura
DOCTYPE without resolving it or expanding DTD entities.

The `coverage-report` job checks GitHub processing for the current upload attempt
and reads the four metrics independently from the selected source. The README
badge shows their minimum, or gray unavailable when evidence is incomplete.
The job writes the badge and report to the `coverage-report` branch while the
main revision still matches, then records both destinations in one summary.
An upload, annotation, or publication failure is recorded independently of
the other destination.
