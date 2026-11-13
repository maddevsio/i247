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

`make health` runs the existing jscpd dependency with `--health` and then
`--complexity` on `src`. It prints the health score and complexity ranking and
writes JSON/Markdown reports under `dist/code-quality/`. CI appends the console
report to its summary and retains the report files with the check log. `make check`
runs the same reports through `healthgate`. The owner's decision of 2026-11-13
(#316) makes overall health and complexity informational. The summary still lists
every file above CX 50; responsibility reasons are not required.

The gate enforces exactly four absolute raw counts in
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

The health script collects source-only raw JSON reports without applying a
percentage threshold; `healthgate` validates and enforces all four raw counts.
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

## Why health and the dead-code gate differ

Health's source-only analysis and the required dead-code scan have different
inputs. Health scans `src`; `make deadcode` scans the repository with
`.jscpd-deadcode.json`, including tests and entry exports, across unused files,
exports, symbols, imports and members. Their dead-code percentages are therefore
not interchangeable.

A source-only probe during #167 reported 3.4% dead code while the repository gate
reported zero on the same tree. Source-only findings included the CI runner,
runtime installer and dependency installer entry modules and APIs. These are
invoked outside a source import graph: `Makefile` calls `ci-runner-main.ts` and
`harness-runtime-main.ts`; `scripts/install-dependencies.sh` calls
`install-dependencies-main.ts`. Tests also exercise the owning functions. The
repository scan has a wider usage graph and the configured entry-export policy;
it reports zero findings for the same code.

For delivery, the authoritative analysis is `make deadcode`, whose complete
scope and five finding categories are explicit in the committed configuration.
The source-only health score remains useful for exploration. Do not delete
entry points or weaken the gate to make the two reports agree.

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
The task-header and priority algorithms retain their existing behavior pending
replacement by native GitHub fields in #281.

The organisation gate runs in both `make quick` and `make check`. Source domains
live below `src/`; `.organisation.json` lists permitted top-level entry points and
sets the maximum immediate file count per directory (64). Tests mirror source
paths: `tests/task/task-status.test.ts` owns `src/task/task-status.ts`, and
`task-status.requirements.test.ts` is a named variant of that same owner. Shared
helpers and data live in `tests/fixtures/`. Every test must name an existing source
owner; fixture helpers are counted toward their directory's file limit too.
