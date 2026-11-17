# Code structure and reports

`make check` enforces ESLint's built-in rules on source and tests:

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
transitive imports and finding categories remain checked. The organisation gate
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

The owner's #747 decision of 2026-11-17 excludes a duplicate only when **both**
matched source ranges consist entirely of static TypeScript `ImportDeclaration`
syntax, including type-only imports. The shared TypeScript-parser classification
applies uniformly to every scanned file. Mixed imports and executable code,
function headers, dynamic imports, `require`, import-equals and re-exports remain
blocking. Unknown or ambiguous source paths, invalid coordinates, parse errors
and malformed reports fail closed. Paths, token tuning and thresholds stay unchanged.

The scanner's original `jscpd-report.json` remains intact. The duplicate gate
writes `classification.json` alongside it, with raw, import-only and blocking
counts and classifications indexed into the raw findings. Gate exit status,
health clone/line ceilings and check-execution `findings` metrics all use the same
blocking classification; check metrics also retain `rawFindings` and
`importOnlyFindings`. Raw findings remain available for explanation. The zero
ceiling continues to apply to every behavioral duplicate.

This exception affects duplicate classification only. Unused imports,
declarations and exports remain subject to the unchanged dead-code gate and
lint rules. Existing declaration/import-ordering rules remain in force; this
policy adds no style exceptions. The owning controlled scanner regression
verifies that import-only duplication passes while unused imports, declarations
and exports in the same fixture still fail the actual dead-code command.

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
| `pr-status.ts` | Native evidence, outcome rows, readiness, Markdown and guarded publication |
| `task-verbs.ts` | Assignment, worker and delivery families; shared context, receipt, operation and publication boundaries |
| `cli.ts` | Input parsing, admission, read commands, execution, CI and delivery queue; GitHub command parsing/publication stay beside their owners |
| `ci.ts` | API observations, run selection, verdicts and evidence |
| `deliver-queue.ts` | Context, selection, candidate observation and readiness |
| `bootstrap.ts` | Project context and role guidance |

Tests follow these boundaries with common fixtures for shared transport and state.
Task hierarchy and priority now use native GitHub fields; see
[native metadata](native-metadata.md).

The organisation gate runs in both `make quick` and `make check`. Source domains
live below `src/`; `.organisation.json` lists permitted top-level entry points and
sets the maximum immediate file count per directory (64). The gate also enforces import direction for the completed `github`, `config` and
`output` cuts: transport depends on shared model/platform code, config may also use
transport, and output may also use config. Domain report/publication adapters live
above these layers. Static imports, re-exports, type imports and literal dynamic
imports follow the same rule, without exceptions or a baseline.
Tests mirror source
paths: `tests/task/task-status.test.ts` owns `src/task/task-status.ts`, and
`task-status.requirements.test.ts` is a named variant of that same owner. Shared
helpers and data live in `tests/fixtures/`. Every test must name an existing source
owner; fixture helpers are counted toward their directory's file limit too.

## Local and hosted checks

Every finished change must pass `make check`: typecheck, lint, tests with
100% statements, branches, functions and lines coverage, zero JSCPD duplicates,
zero dead-code findings, and build. Do not weaken thresholds or add suppressions.
GitHub Actions must pass `check` for the exact candidate SHA.

ESLint limits complexity to 15, function length to 60, nesting depth to 4 and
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
sets two workers on the observed two-CPU runner; other phases retain the default.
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
