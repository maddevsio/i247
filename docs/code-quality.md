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

The health script collects the dashboard and gate-scope duplicate JSON reports
without applying a percentage threshold; `healthgate` validates and enforces all four raw counts.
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

All three scripts use `.jscpd.json` for paths, duplicate tuning and dead-code entry declarations, with a separate `--output` directory per run. Health duplicate counts use exactly the duplicate gate paths and tuning.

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
sets the maximum immediate file count per directory (64). Tests mirror source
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
`make check` enforces four committed raw-count ceilings (clones, cloned lines,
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

## Go migration gates (wave 0)

The foundation pins Go 1.27.4 via `toolchain` and hosted setup-go. Tool dependencies
live in `scripts/go-tools/go.mod` and its checksum file, separate from the shipped
binary's module. `make go-generate` discovers `internal/*/register.go`; all Go
build, test and analysis targets depend on generation. The resulting composition
file is untracked. Registration rejects duplicate verb names. Only a descriptor
marked ready contributes to the executable capability manifest; wave 0 keeps
command-help unready until its complete conformance contract passes.

| Concern | Tool | Why |
| --- | --- | --- |
| Duplicate code | jscpd | One repository scanner includes Go and TS; no dupl. |
| Per-package unused declarations | golangci unused / unparam | Finds unused declarations and parameters within packages. |
| Whole-program unreachable code | x/tools deadcode | Complements package checks with executable and test reachability. |
| Static correctness | golangci staticcheck, govet, ineffassign | Aggregated analyses; no separate staticcheck invocation. |
| Unchecked errors | errcheck | gosec G104 off: same concern. |
| Error chains / boundary context | errorlint / wrapcheck | Checks error-chain inspection and contextual boundary wrapping respectively. |
| Nil correctness | nilnil, nilerr; pinned NilAway | Invalid nil return pairs, error-dependent returns, and interprocedural nil-flow respectively. |
| Security of source | golangci gosec | Checks unsafe source patterns. |
| Vulnerable dependencies/toolchain | govulncheck | Checks reachable published vulnerabilities rather than duplicating source lint. |
| Cyclomatic / cognitive complexity | cyclop / gocognit | Separate path-count and comprehension budgets; no jscpd Go complexity pass. |
| Nesting / maintainability | nestif / maintidx | Nested conditions and aggregate maintainability respectively. |
| Readability / function size | revive, gocritic, funlen | Naming/style, targeted code diagnostics, and a 60-line/40-statement function budget. |
| Exhaustive enum switches | exhaustive | Detects omitted enum members. |
| Suppression hygiene | nolintlint | Requires a named linter and explanation; no blanket exclusions or presets. |
| Formatting / imports | golangci gofumpt / goimports | One formatting pipeline, with no separate formatter gate. |
| Test progress / reports | gotestsum | Named progress, JSON and JUnit output under ignored `dist/go/`. |
| Goroutine leaks | goleak in TestMain | Checks package tests leave no background work. |
| Race safety | go test -race | Checks conflicting memory access while running real contracts. |

Coverage is an unfinished wave-0 gate at the foundation checkpoint: `go-test`
emits a statement profile, which does **not** prove branch coverage. Full coverage
instrumentation, negative gate evidence and measured warm/local and ARM CI timings
must land before #627 is reported complete. The local Go budget is approximately
60 seconds for cached lint and tests and for warm-cache CI Go gates. A cold
CI cache miss may include the approximately 197-second tool compilation; the
Go step retains a five-minute timeout.
Cold tool compilation is recorded separately from cached execution. No linter
has been dropped at this checkpoint.

Foundation checkpoint measurements on the factory host, 2026-11-16: cached
`make go-lint go-test` took 2.45 seconds; cached build, lint, tests, vulnerability,
deadcode and NilAway targets together took 21.25 seconds. These are scaffold
measurements, exclude initial tool compilation, and do not establish ARM CI time.
Deleting `cmd/i247/registry_gen.go` followed by `make go-build` regenerated the
composition and built the executable successfully. `make quick` passed with the
TS gates retained and the new Go lint/test targets enabled.

A disposable Go package containing `os.Chdir("/")` without checking its error
is rejected by errcheck. Gosec G104 is disabled globally because unchecked errors
belong to errcheck; every other gosec rule remains enabled. This is concern-owner
configuration approved by the coordinator, with no path/file exclusions or
`//nolint`. The negative probe is analyzed, never executed, and removed afterward.

On 2026-11-16 the same Go quick targets took **197.60 seconds uncached**, with
private empty `GOCACHE` and `GOLANGCI_LINT_CACHE` directories. This includes
compilation of the pinned tools, application packages and race-enabled tests;
module downloads and Go toolchain installation were already cached. Both lint
and tests passed. The earlier cached measurement remains 2.45 seconds; the
approximately 60-second local budget applies to routine cached checks. The cold
measurement is not a fresh-install or ARM CI measurement. Shared host caches
were left intact, and the private caches were removed after measurement.

After disabling only G104, the repeated negative probe produced exactly one
finding: `Error return value of os.Chdir is not checked (errcheck)`. No G104
finding remained. This retains the unchecked-error gate under its sole owner.

Hosted CI explicitly enables setup-go module and build caching, keyed on both
`go.sum` and `scripts/go-tools/go.sum` (with setup-go's platform/toolchain key).
The Go gate step records its elapsed seconds, exit status, exact checked-out SHA,
runner and cache-hit observation in `go-gates.json`, retained in the check
artifact and summarized in the run. An exact setup-go cache hit labels the run
warm; a miss/partial restore labels it cold and does not claim the host's local
cache directories were empty. Every successful or failed completed Go gate step
records timing. A warm run above approximately 60 seconds emits a workflow
warning for AC-04 reporting; cold misses do not trigger that budget warning.
Actual cold and warm ARM CI observations remain required before closing AC-04;
local measurements above are not substituted for CI evidence.
