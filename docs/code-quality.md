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
report to its summary and retains the report files with the check log. `make check` runs the same reports through `healthgate` and refuses scores below
`contracts/health-baseline.json`. Both the overall score and complexity dimension
must meet their committed floors. The floors may only increase relative to the
candidate's main ancestor; missing Git history refuses the gate. CI checks out
full history for that comparison. An absent baseline at the ancestor permits its
initial introduction, without relaxing the candidate's measured score checks.

The complexity report includes every file, and the health summary names every
file above jscpd's whole-file complexity boundary (CX > 50). Each such file must
be recomposed or have a one-line responsibility reason in the baseline's
`denseFiles`. Reasons explain retained density and do not remove any code from
scoring. To ratchet after a pass, run `make health`, raise the two floors to the
reported scores, assess newly complex files, then run `make check`.

The #273 pass on `a30a3d3` changed health 79.4 → 81.2 and complexity
73.7 → 79.6 after integrating main `c48034b` (including #281). It separated CI result
parsing/rendering, decision policy/receipts, publication facts, Markdown comment
masking, mutation receipt/retry responsibilities and capacity freshness. Original exports and
behavior remain compatible. The remaining dense modules and reasons are listed
beside the floors.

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
