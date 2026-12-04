# Go migration plan

#613 is the planning precondition for #536. This replaces its tentative domain waves; it does not authorize the port. No Go implementation is included. Existing [#623](https://github.com/maddevsio/i247/issues/623), which absorbs #589 and depends on #536, is the LAST wave; it is not a new draft in this batch.

#595 closed on 2026-11-15; #536 still requires the listed TS bug deliveries and disposition of remaining features. Its service-install comment is recorded below; existing behavior remains the migration contract.


## Observed TypeScript graph

Analyzed main `32593e61cfd43250b2f8a7a2a9998c5613a86741`: 431 TS source files, 26 top-level nodes. [Full adjacency and SCC evidence](go-migration-imports.json) records static imports/re-exports (including type imports) and literal dynamic imports. Relative paths are normalized and grouped by first src path segment; same-domain edges are omitted. This is a domain condensation, not a claim that every pair of files forms a cycle. Variable command discovery is an additional composition edge, not a hidden domain dependency.
Every strongly connected component:

- adr, board, bootstrap, capacity, ci, cli, commands, config, delivery, documentation, findings, github, native, notifications, output, pr, publication, quality, runtime, schedules, sensors, task, throttle, tools. Nontrivial cycle.
- main.ts. Singleton; no inter-domain cycle.
- test-progress. Singleton; no inter-domain cycle.

All cycles in the top-level graph are inside the one 24-node component. Enumerating elementary paths would repeat the same architectural problem; the edge table below accounts for every internal SCC edge. The issue’s ten-domain chain was illustrative, not the complete SCC.

TypeScript first cut (#675), based on `f4d60e69`: `github` now contains transport,
accounting and request admission; publication, task and delivery adapters live with
those domains. `config` owns the shared configuration schemas, and `output` keeps
rendering primitives; report adapters that compose domain decisions live with their
owners. Shared readiness types are in `model`, and process progress/locks are in
`platform`. The organisation gate enforces downward imports for these three cut
layers (including type imports and literal dynamic imports), without a baseline or
exceptions. The historical graph and proposed later cuts below remain unchanged;
this slice does not claim the remaining domains are acyclic.

## Package rules and cycle cuts
Level 0 contains `model` (config values, task/PR/evidence DTOs; no loading or execution), `fault` (typed refusal/unknown-effect errors and exit mapping), `ports` (low-level GitHub request/response transport, process, filesystem, clock, state and output interfaces), and `command` (verb request/response and registration descriptors). These packages import only the standard library. Transport/output ports own their wire envelopes and use primitive values or byte payloads; domain DTOs stay in model and adapters perform conversion. No sibling core imports; no core package imports an adapter or CLI slice.
From wave 0, the public executable contract is the installed `i247` resolved through PATH. Command descriptors, generated briefings, schedule invocations and process ports carry that command name, never a source-checkout executable path or runtime environment directory. Transitional TS dispatch stays private behind that installed entry point.

Observed legacy assumption: both `bin/i247` and `bin/i247.mjs` currently inject the default config as `<installation>/i247.yaml` (the `process.argv` assignment at line 28). Replace that injection, rather than copying it into Go: the composition root parses an explicit config override and passes the invocation cwd to one `configstore` resolver. With no override, the resolver walks cwd and its parents and selects the nearest `i247.yaml`; with an override it uses that file. Missing configuration produces the configured refusal/onboarding guidance, never a fallback under the binary installation. No domain repeats this resolution or derives config/assets from the executable directory.

Config discovery is a shared command bootstrap concern: `configstore` searches from cwd upwards for committed `i247.yaml`; explicit `--config` overrides discovery. Paths in the config resolve relative to its owning repository/config root, not the executable installation. Every repository owns its own config; i247’s file configures i247 only. These contracts are established in the early layout so #623 can finish installation/onboarding without rewriting every slice. The #623 default template is embedded in the binary, not copied from i247’s own operational config.

Level 1 platform packages import only level 0: `configstore` loads/validates config and operational values through injected store interfaces; `throttle` owns request admission; `githubtransport` implements transport using injected admission, process and accounting interfaces; `output` renders core DTOs; `policy` owns pure readiness/ownership/decision rules. Sibling services are wired by composition, never sibling imports. Runtime-specific validation is injected into configstore, not imported from runtime/CI/sensors.
Later packages may import foundation/platform and the packages of their explicit prerequisite issues below. No imports of a peer or higher level, no child package importing its parent, no domain importing the executable. Presentation consumes DTOs rather than task/PR services. Task and PR consume policy/evidence services rather than importing each other. CI receives candidate and merge tuple DTOs; delivery calls CI, never the reverse. Notifications use injected sinks; sensors observe DTOs/services downward; scheduling invokes registered commands through an injected runner, never imports the application.
Cycle edge cuts (each row covers all observed SCC-internal outgoing edges from that domain):

| TS domain → dependencies | Go replacement / cut |
| --- | --- |
| adr → cli, config, output | local reads catalog/config values |
| board → ci, cli, config, findings, github, native, pr, publication, task | board composes task/pr reads downward |
| bootstrap → capacity, cli, config, github, output, pr, task | briefing in board; role/context values in model |
| capacity → cli, config, github, runtime, throttle | capacity uses provider/process/throttle ports |
| ci → cli, config, delivery, github, native, pr, quality, task, throttle | ci reads tuple DTOs; delivery/PR/task callbacks removed |
| cli → adr, board, bootstrap, capacity, ci, commands, config, delivery, github, output, pr, publication, quality, runtime, sensors, task, throttle, tools | command contracts; executable-only composition |
| commands → adr, bootstrap, cli, config, findings, github, notifications, quality, schedules, sensors, task | package-local descriptors; generated executable imports |
| config → ci, cli, github, notifications, output, pr, schedules, sensors, throttle | model + configstore; domain validators injected |
| delivery → ci, cli, config, github, native, pr, task, throttle | delivery orchestrates task/pr/CI downward |
| documentation → cli, config | reference/schema descriptors in command/local |
| findings → cli, config, github, pr, task | finding is a task slice |
| github → adr, board, bootstrap, ci, cli, config, delivery, output, pr, publication, runtime, task, throttle | githubtransport; policy/publication extracted above transport |
| native → cli, config, github, task | native uses GitHub transport and model only |
| notifications → bootstrap, cli, config, schedules | notifications receives transport/process ports |
| output → board, bootstrap, capacity, ci, cli, config, github, pr, sensors, task, throttle | output renders model DTOs only |
| pr → ci, cli, config, github, publication | pr reads policy + evidence, never task/board |
| publication → cli, config, github, pr, runtime, task | publication uses state/transport ports; no domain decisions |
| quality → ci, cli, config, documentation | wave-0 build tooling + runtime quality in local/runtime; DTOs only |
| runtime → cli, config, github, pr | runtime uses process/config ports; no command dispatcher import |
| schedules → capacity, cli, config, notifications, runtime, sensors | schedules receives command-runner port |
| sensors → board, capacity, ci, cli, config, github, pr, quality, runtime, throttle | sensors receives read observations/process port |
| task → board, bootstrap, ci, cli, config, delivery, findings, github, native, output, pr, publication, runtime, throttle | task reads policy + evidence, never PR/board/output adapters |
| throttle → board, capacity, ci, cli, config, github, pr, runtime | throttle consumes config values/clock/accounting ports |
| tools → config, github | local/runtime helpers behind process ports |

Project source installation is exercised through `make update-from-source`.
Keep its locked install, conformance, read-only smoke and rollback checks in the
project runtime route. The public `update` and `rollback` fixtures exercise
client installation. See the [runtime contract](harness-runtime.md).

## Dependency levels, slices and ownership
`wave = 0` for foundation; otherwise `1 + max(wave of depends)`. Issue edges are delivery prerequisites; package imports may use only their lower-level prerequisite closure. Infrastructure has no independently switched CLI. Each row is one sub-issue; multiple small platform packages intentionally have one writer.

| Sub-issue id | Level / wave | Depends on | Packages | Whole verbs |
| --- | --- | --- | --- | --- |
| foundation | 0 | — | model, fault, ports, command | command-help |
| platform | 1 | foundation | configstore, throttle, githubtransport, output, policy | config |
| native | 2 | platform | native | github-inventory |
| publication | 2 | platform | publication | shared services only |
| ci | 3 | native | ci | ci-status, ci-dispatch |
| runtime | 2 | platform | runtime | harness-install, harness-rollback, update, rollback, verify |
| capacity | 2 | platform | capacity | capacity, capacity-reset |
| local | 2 | platform | local | adr, conflict-hotspots |
| task | 4 | ci, publication, runtime | task | task-new, task-edit, task-ready, task-triage, task-assign, task-release, task-start, task-status, task-update, task-impl, task-decision, task-reconcile, task-cleanup, review, decide, handover, finding |
| pr | 4 | ci, publication | pr | pr-status, pr-status-update, pr-check |
| board | 5 | task, pr, capacity | board | board, briefing |
| delivery | 5 | task, pr | delivery | deliver, task-deliver, deliver-queue |
| notifications | 2 | platform | notifications | notify |
| sensors | 6 | board, delivery | sensors | sense |
| schedules | 7 | sensors, notifications | schedules | schedule |
| existing #536 completion | 8 | all batch slices, then serialized Node removal | final integration | all migrated verbs |
| existing #623 — LAST wave | 9 | #536 and every batch slice | installed distribution + onboarding | init, start, --version; root config discovery |
The executable `cmd/i247` is the composition root, logically above all slices; its scaffolding is owned by wave 0 rather than imported by domains. Build-time discovery generates an untracked aggregator from each `internal/<pkg>/register.go` plus package-local readiness descriptors. The wave-0 generator owns that mechanism and rejects duplicate verbs; later PRs never edit an import list or central registry. Go has no runtime source discovery: this is generation before compilation, not dynamic Go imports.
Wave 0 also owns the ARM `i247-ci` build job with actions/setup-go, pinned module/tool dependencies, hermetic shared helpers and mixed-runtime conformance selection. Retain existing TS gates and add Go compilation, 100% coverage gates, govulncheck, deadcode (golang.org/x/tools), staticcheck and jscpd duplicate/complexity checks; no threshold reductions or exclusions. Standard Go coverage alone measures statements, so wave 0 must prove how the full configured coverage contract is enforced before claiming the migration gate green.

Wave 0 first proves dispatch with the complete local `command-help` slice. The installed binary dispatcher reads a generated capability manifest and forwards original argv, stdin, environment, exit code and signals to Go only for a ready verb; all others use TS. Ready means parser/help/schema, trusted identity, admission, service logic, transport/state, output/progress and explicit recovery all pass for that verb. Failure in Go never silently replays a write in TS. Config’s whole subcommand family moves together. `help` remains the unified launcher catalog, tested for mixed TS/Go registrations.
Package-local code may call lower-level services but never recursively shell out to TS for part of a ported verb. Batch gating is by verb slice, not by directory copied. Shared libraries may land without moving a verb.
Ownership uses literal file paths and recursive directory prefixes (trailing slash), not globs. The batch is authoritative; the committed table test checks prefix overlap, derived waves and unique verb ownership.

| Owned paths | Package / sub-issue |
| --- | --- |
| `internal/model/`, `internal/fault/`, `internal/ports/`, `internal/command/`, `tests/fixtures/conformance/scenarios/command-help/`, `go.mod`, `go.sum`, `cmd/i247/`, `bin/`, `scripts/`, `Makefile`, `.github/workflows/check.yml`, `package.json`, `package-lock.json`, `tests/fixtures/conformance/runner.ts`, `tests/fixtures/conformance/group-tests.ts`, `tests/fixtures/conformance/registry.ts`, `tests/fixtures/conformance/data.ts`, `tests/fixtures/conformance/fixtures/`, `internal/testkit/`, `vitest.config.ts`, `vitest.conformance.config.ts`, `.jscpd.json`, `.jscpd-deadcode.json`, `.organisation.json`, `contracts/`, `tests/cli/cli.conformance-acceptance.test.ts`, `tests/cli/cli.conformance-creation-runtime.test.ts`, `tests/cli/cli.conformance-delivery.test.ts`, `tests/cli/cli.conformance-lifecycle.test.ts`, `tests/cli/cli.conformance-observations.test.ts`, `tests/cli/cli.conformance-readiness.test.ts`, `tests/cli/cli.conformance-results.test.ts`, `tests/cli/cli.conformance-review.test.ts`, `tests/cli/cli.conformance.test.ts`, `tests/fixtures/conformance/README.md`, `tests/fixtures/conformance/client`, `tests/fixtures/conformance/i247-built`, `tests/fixtures/conformance/operational.ts`, `tests/fixtures/conformance/process.mjs`, `tests/fixtures/conformance/requests.ts`, `tests/fixtures/conformance/responder.ts`, `tests/fixtures/conformance/transport.mjs`, `tests/fixtures/conformance/verbs/` | foundation |
| `internal/configstore/`, `internal/throttle/`, `internal/githubtransport/`, `internal/output/`, `internal/policy/`, `tests/fixtures/conformance/scenarios/config/` | platform |
| `internal/native/`, `tests/fixtures/conformance/scenarios/github-inventory/` | native |
| `internal/publication/` | publication |
| `internal/ci/`, `tests/fixtures/conformance/scenarios/ci-status/`, `tests/fixtures/conformance/scenarios/ci-dispatch/` | ci |
| `internal/runtime/`, `tests/fixtures/conformance/scenarios/harness-install/`, `tests/fixtures/conformance/scenarios/harness-rollback/`, `tests/fixtures/conformance/scenarios/update/`, `tests/fixtures/conformance/scenarios/rollback/`, `tests/fixtures/conformance/scenarios/verify/` | runtime |
| `internal/capacity/`, `tests/fixtures/conformance/scenarios/capacity/`, `tests/fixtures/conformance/scenarios/capacity-reset/` | capacity |
| `internal/local/`, `tests/fixtures/conformance/scenarios/adr/`, `tests/fixtures/conformance/scenarios/conflict-hotspots/` | local |
| `internal/task/`, `tests/fixtures/conformance/scenarios/task-new/`, `tests/fixtures/conformance/scenarios/task-edit/`, `tests/fixtures/conformance/scenarios/task-ready/`, `tests/fixtures/conformance/scenarios/task-triage/`, `tests/fixtures/conformance/scenarios/task-assign/`, `tests/fixtures/conformance/scenarios/task-release/`, `tests/fixtures/conformance/scenarios/task-start/`, `tests/fixtures/conformance/scenarios/task-status/`, `tests/fixtures/conformance/scenarios/task-update/`, `tests/fixtures/conformance/scenarios/task-impl/`, `tests/fixtures/conformance/scenarios/task-decision/`, `tests/fixtures/conformance/scenarios/task-reconcile/`, `tests/fixtures/conformance/scenarios/task-cleanup/`, `tests/fixtures/conformance/scenarios/review/`, `tests/fixtures/conformance/scenarios/decide/`, `tests/fixtures/conformance/scenarios/handover/`, `tests/fixtures/conformance/scenarios/finding/` | task |
| `internal/pr/`, `tests/fixtures/conformance/scenarios/pr-status/`, `tests/fixtures/conformance/scenarios/pr-status-update/`, `tests/fixtures/conformance/scenarios/pr-check/` | pr |
| `internal/board/`, `tests/fixtures/conformance/scenarios/board/`, `tests/fixtures/conformance/scenarios/briefing/` | board |
| `internal/delivery/`, `tests/fixtures/conformance/scenarios/deliver/`, `tests/fixtures/conformance/scenarios/task-deliver/`, `tests/fixtures/conformance/scenarios/deliver-queue/` | delivery |
| `internal/notifications/`, `tests/fixtures/conformance/scenarios/notify/` | notifications |
| `internal/sensors/`, `tests/fixtures/conformance/scenarios/sense/` | sensors |
| `internal/schedules/`, `tests/fixtures/conformance/scenarios/schedule/` | schedules |
All shared test helpers, shared fixture blobs, module/lockfiles, launcher registry/generator, CI workflow and Makefile remain wave-0-owned throughout migration. Later dependency requests are queued to that owner and serialized before the requesting slice; never edit go.mod/go.sum in parallel. Prefer standard library dependencies; predeclare approved tools/libraries in wave 0. New verb fixtures stay under their owned scenario directories. Existing shared fixture blobs are read-only to later waves.
Wave 8 completes #536 with Node removal as a serialized integration step after every slice, external sensor/schedule smoke and the completed [#595 architecture reconciliation](https://github.com/maddevsio/i247/blob/46d3f79fd18dd1b377f014e7fc23a73934921947/docs/reports/adr-reconciliation-595.md). The wave-0 owner retains root/shared-file ownership for that integration; assign a separate cleanup task only after all slice writers release and explicitly transfer paths. Do not delete TS implementations in parallel slice PRs. Record old/new CLI cold-start and suite wall times per wave without weakening behavior gates. This completes the port before the LAST wave, #623; #536 must not depend on #623, which would reverse the existing depends edge.

## LAST wave 9: existing #623 (depends on #536 and every slice; absorbs #589)

This is the final migration task, after all slices and #536 completion. Reference existing issue #623; do not create another task for this scope. Its native depends set must include #536 AND all 15 migration slices: foundation, platform, native, publication, ci, runtime, capacity, local, task, pr, board, delivery, notifications, sensors and schedules. These are direct edges, not only the transitive edge through #536. `finalWave.depends` records #536 plus the in-batch ids; the supervisor resolves those ids to native issue numbers and updates existing #623 after publishing the drafts. No new #623 request is created.

- Ship one Go binary for linux/darwin/windows × amd64/arm64 on GitHub releases, with an install one-liner; if release distribution is blocked, document the blocker and ship clone plus the planned Make `install` target as the fallback. Both routes install `i247` on PATH and prove the planned version flag on a clean machine/container.
- Commit `i247.yaml` at each target repository’s root. Move i247’s own operational config to its root and update all callers/references. Preserve cwd-upwards discovery and the explicit `--config` override designed in the earlier waves.
- Add the `init` verb (interactive or with defaults) from the embedded commented standard-topology template: coordinator, implementer, reviewer, scheduling and sensors. Detect repository, default branch, CI workflow and language; do not seed other repositories from i247’s own config.
- Add the state-driven `start` verb: prerequisites → config → config check → one-time bootstrap PR/human merge → handover storage → coordinator launch prompt → schedules. This absorbs #589.
- Make every briefing, schedule, document and agent prompt invoke the installed `i247` by command name through PATH (with any explicit config override preserved), not a captured install directory or checkout path. Finish removal of checkout-relative execution and runtime-directory requirements from the normal path. Add an approximately ten-line README “Install & start” section.
- Record dogfood transcripts on i247 and a fresh notetaker checkout, including default initialization → config validation → startup and the owner’s one-time bootstrap merge. A fresh agent given only “turn on i247 in this repo” must reach a running coordinator through `start`. Keep real-machine dogfood evidence separate from hermetic unit/process tests.

### #623 installed-binary and onboarding tests (separate from 42-verb parity)

The installed executable embeds its built-in config template, schemas/registration metadata and default briefing/prompt material. Project-specific context comes from the selected target repository or explicit configured resources. By #536 completion and #623 installation, execution and embedded assets work without a TS checkout, Node, npm, tsx or dist files; the transitional TS fallback described for early waves is removed. A clean temporary installation must prove this rather than borrowing assets from the build checkout.

These additions are separate from the unchanged 42-verb TS parity inventory below; register the new onboarding verbs locally in #623:

| Contract | Required hermetic tests / acceptance evidence |
| --- | --- |
| Discovery/composition | Nested cwd finds nearest ancestor root config; explicit config overrides discovery; absent config refuses/guides startup; two target repositories stay isolated; moving the installed executable does not alter config or relative resource resolution. |
| Standalone distribution/assets | Run the installed executable from a clean directory with only its binary, selected target files and controlled external-tool fixtures. No TS/source checkout, Node/npm/tsx, dist or install-relative config/assets are available. Prove version, config validation, schema/help, embedded defaults and briefing/prompt assets still work. |
| init | Embedded standard-topology defaults, interactive/defaults modes, detected repository facts, valid commented config in target root, existing-file handling and per-target isolation; prove i247’s own operational config is not copied. |
| start | Every state-driven prerequisite/config/bootstrap/handover/coordinator/schedule step, refusal and resume. Control filesystem/process/clock boundaries; record the separate fresh-agent and notetaker dogfood transcripts including the one-time human bootstrap merge. |
| PATH callers | Briefing output, schedule process argv and generated agent prompts invoke command name i247 through controlled PATH, retain explicit overrides, and work after relocation of the executable without captured checkout/install paths. |
| Final install | Clean-machine/container install/version proof for release binaries or the documented fallback, then i247 and notetaker install/init/start transcripts. |


Ownership is transferred only after ALL earlier slice and integration writers explicitly release their paths, including #536 completion: #623 owns distribution/install wiring, root `i247.yaml`, the removal of the old operational config location, README/caller references, and `internal/onboarding/` with its local registration/tests. Shared module, build, launcher, Makefile, CI and fixture paths remain exclusively wave-0-owned during port waves; #623 may change them only after that explicit final transfer. There is no parallel owner or duplicate draft for #623. The supervisor records the release-to-#623 handoff before assignment; until that record exists the earlier owner remains the sole writer. The final transfer includes the following resources, not just onboarding’s new package:

| Transferred paths/resources | Owner before release → owner after all releases |
| --- | --- |
| Makefile, scripts/install/distribution wiring, module/lockfiles and launcher/registry | wave-0/integration writer → #623 |
| .github/workflows/check.yml and release workflow wiring | wave-0/integration writer → #623 |
| root i247.yaml and deletion/update of the legacy operational config location | existing config/integration writer → #623 |
| README.md, AGENTS.md, docs and generated operator guidance | their existing writers → #623 |
| briefing, schedule and prompt caller implementations/assets | board/schedules/package owners → #623 |
| shared fixtures, runner/helpers needed for standalone installation tests | wave-0 fixture owner → #623 |
| internal/onboarding registration and tests | new paths → #623 |



## Sub-issue publication
[Machine-readable draft batch](go-migration-issues.json) contains task-new request bodies, local depends ids, paths, verb scenarios and required tests. `task-new --help` and implementer briefing reserve creation to supervisor/coordinator; IMP-613 cannot publish them. Supervisor publishes the review-approved SHA in topological order, maps in-batch ids to issue numbers and submits native `--depends` edges with `--parent #536` and state `backlog`, keeping tasks backlog until #613 and #536 preconditions are delivered. Reconcile created numbers back into this batch. Drafts are complete; live sub-issue creation remains supervisor-owned AC-02 work.

## Per-verb conformance gaps (AC-03)
Source: `tests/cli/cli.conformance*.test.ts`, `tests/fixtures/conformance/registry.ts`, scenario JSON and `runner.ts` on the analyzed SHA. Every one of the 42 executable verbs already has success + refusal; publication verbs have retry cases. Most refusals only reject an unknown field. Coverage of a catalog entry is not complete behavior coverage. The runner checks JSON/schema and recorded process/transport consumption; it does not yet establish text/HTML, all subcommands, help/Markdown parity, signals or clock-sensitive waits.
Before any switch, retain existing scenarios unchanged, add these named behavioral cases to its scenario directory (or package-local hermetic process tests where the runner lacks a boundary), then run the same contract with `I247_CONFORMANCE_BINARY` selecting TS, Go and mixed launcher. Wave 0 owns any runner/clock/shared-helper extension. Universal additions: help/schema and flags/JSON/Markdown equivalence where supported; text/HTML where supported; unknown flags; stdout/stderr/progress/quiet and exit parity. Timers use controlled clocks; processes/filesystems/GitHub are disposable fixtures, not real services. Required per-verb additions follow; they are obligations to prove before porting, not claims of current failures.

| Verb (slice) | Existing cases | Required additional black-box behavior |
| --- | --- | --- |
| command-help (foundation) | refusal: unknown payload field; success: main path | Role/stage-filtered help, every verb --help/--schema, unknown verb/option, JSON/Markdown/flags parity. |
| config (platform) | refusal: unknown payload field; retry: uncertain variable update followed by explicit retry; success: tracked operational values | reference/show/set/unset, YAML validation, store precedence, unauthorized writer and invalid key refuse before write. |
| github-inventory (native) | refusal: unknown payload field; success: main path | Pagination/truncation, missing OAuth scopes, REST/GraphQL accounting and unavailable observations. |
| ci-status (ci) | refusal: unknown payload field; success: exact run green | Wrong SHA/run/attempt/parents, missing artifacts, stale base, wait timeout and failed/cancelled runs. |
| ci-dispatch (ci) | refusal: unknown payload field; retry: uncertain workflow request is observed before retry; success: persist and request current head | Tuple-bound merge-result dispatch, wrong ref, duplicate observation and explicit retry after unknown effect. |
| harness-install (runtime) | refusal: unknown payload field; success: verified activation | Wrong checkout/revision, failed smoke/build, lock contention, stale activation and packaged-runtime path; no real network/build in fixtures. |
| update (runtime) | refusal: unavailable local artifact; success: verified local artifact | Digest, package identity, pinned source checkout through the same client activation, configuration, and failed activation preserving the current release. |
| rollback (runtime) | refusal: no retained previous release; success: restore retained release offline | Verify pointer recovery and retained client identity. |
| harness-rollback (runtime) | refusal: unknown payload field; success: verified activation | Wrong checkout/revision, failed smoke/build, lock contention, stale activation and packaged-runtime path; no real network/build in fixtures. |
| verify (runtime) | refusal: unknown payload field; success: exact clean revision | Wrong checkout/revision, failed smoke/build, lock contention, stale activation and packaged-runtime path; no real network/build in fixtures. |
| capacity (capacity) | refusal: unknown payload field; success: recorded advisory quota | All configured providers, unknown/stale quota, routing and text/HTML output. |
| capacity-reset (capacity) | refusal: supervisor cannot spend resets; retry: unknown effect requires explicit persisted-key retry; success: guarded banked reset through fake app server | Exhausted bank, invalid account and persisted retry identity across restart. |
| adr (local) | refusal: unknown payload field; success: list empty catalog | list/show/new/supersede/archive/check and status-filter paths, invalid IDs and empty/malformed catalogs. |
| conflict-hotspots (local) | refusal: invalid duration; success: manual resolution counts | No conflicts, rename/path quoting, octopus exclusion and JSON/text parity. |
| task-new (task) | refusal: unknown payload field; retry: uncertain publication then same-command retry; success: main path | Template validation, supervisor/coordinator authority, native parent/depends/priority and partial creation retry. |
| task-edit (task) | refusal: unknown payload field; retry: uncertain publication then same-command retry; success: main path | Explicit backlog/auto state, changed requirements, uncertain body/label write and readback recovery. |
| task-ready (task) | refusal: unknown payload field; retry: uncertain publication then same-command retry; success: main path | Open dependencies, admission refusal and already-ready idempotence. |
| task-triage (task) | refusal: specialist cannot triage; retry: uncertain canonical write recovery; success: main path | Native dependencies/priority, closed task and unauthorized coordinator/specialist. |
| task-assign (task) | refusal: unknown payload field; retry: uncertain publication then same-command retry; success: main path | Existing conflicting owner, closed dependencies, actual alias/session and decision assignment separation. |
| task-release (task) | refusal: unknown payload field; retry: uncertain publication then same-command retry; success: main path | Foreign session, active receipts, decision release and label recovery. |
| task-start (task) | refusal: foreign session cannot start owned work; refusal: unknown payload field; retry: uncertain publication then same-command retry; success: main path | Wrong checkout/cycle, repeated start, stopped assignment and lock contention. |
| task-status (task) | refusal: unknown payload field; success: main path | Unassigned/pending/stopped/delivered states, attachments, changed requirements and unknown CI. |
| task-update (task) | refusal: unknown payload field; retry: uncertain publication then same-command retry; success: main path | All supported operations, invalid transitions, persisted retry and foreign owner. |
| task-impl (task) | refusal: unknown payload field; retry: uncertain publication then same-command retry; success: main path | Wrong PR/head, AC evidence validation, missing ownership and changed requirements. |
| task-decision (task) | refusal: unknown payload field; retry: uncertain publication then same-command retry; success: main path | Each decision purpose, wrong role/head/cycle, reject/approve and independent owner. |
| task-reconcile (task) | refusal: unknown payload field; retry: uncertain publication then same-command retry; success: main path | Closed issue, missing PR, drift and uncertain publication reconciliation. |
| task-cleanup (task) | refusal: unknown payload field; success: remove owned merged checkout | Foreign/unmerged/dirty checkout refuses; missing checkout and failed cleanup retry. |
| review (task) | refusal: unknown payload field; retry: uncertain publication then same-command retry; success: main path | Foreign decision assignment, reject/approve, exact revision mismatch and carry-over lineage. |
| decide (task) | refusal: unknown payload field; retry: uncertain publication then same-command retry; success: main path | Acceptor assignment, accept/reject, exact revision mismatch and changed requirements. |
| handover (task) | refusal: unknown payload field; success: latest role records and board pointer | record/read, role/session filtering, missing history and artifact inventory. |
| finding (task) | refusal: unknown payload field; retry: uncertain publication then same-command retry; success: main path | Parent/found-in/dependency metadata, duplicate retry and invalid scope. |
| pr-status (pr) | refusal: unknown payload field; success: main path | Head/base drift, unknown evidence, carried decisions and JSON/text/HTML readiness. |
| pr-status-update (pr) | refusal: unknown payload field; retry: uncertain publication then same-command retry; success: main path | Foreign owner/new schema refuse, concurrent body change and label/create recovery. |
| pr-check (pr) | refusal: unknown payload field; retry: stale readiness publication then same-command retry; success: main path | Exact head/merge tuple, stale base and independent outcome missing; publication readback recovery. |
| board (board) | refusal: unknown payload field; success: main path | Partial pagination, native CI attempt mismatch, readiness labels, unknown state and HTML/text. |
| briefing (board) | refusal: unknown payload field; success: main path | Every role, issue ADR/context pointers, language/sender overrides, missing project. |
| deliver (delivery) | refusal: unknown payload field; retry: uncertain publication then same-command retry; success: main path | Expected-head refusal, fresh base/merge CI, OAuth workflow scope, merge-then-close recovery and branch lease. |
| task-deliver (delivery) | refusal: unknown payload field; retry: stale readiness publication then same-command retry; success: main path | Alias parity with deliver including fresh merge CI, close retry and cleanup partial failure. |
| deliver-queue (delivery) | refusal: unknown payload field; retry: uncertain readiness publication is observed on queue retry; success: main path | Queue ordering, blocked candidate skipping, moved base, unknown merge outcome and repeat resume. |
| notify (notifications) | refusal: missing required selectors; success: owner delivery schema | Disabled/missing driver, delivery failure/unknown outcome, selector authorization and exact payload. |
| sense (sensors) | refusal: unknown sensor; success: existing conflict sensor | Every built-in plus argv adapter, unknown observations, thresholds/audience and failed subprocess. |
| schedule (schedules) | refusal: missing scheduling configuration; success: dry-run threshold digest | run/loop and restart/dedup, due-time clock boundaries, failed T3 delivery, quiet/threshold behavior; service install/uninstall contract needs owner scope confirmation. |
The #536 owner comment asks for kardianos/service install/uninstall instead of Node keep-alive one-liners (cron only if needed). The schedules draft carries the requirement, but service installation is new behavior: supervisor must bound platform/privilege/service tests before implementation; it is not silently added to the TS parity baseline.

## Verification
`make test` includes `tests/quality/organisation.go-migration.test.ts` for ownership/dependency/verb tables and `tests/task/task-template.go-migration.test.ts` for every task-new request. The latter uses the actual `schemaDocument` schema behind `task-new --schema` and the `taskText` parser used by task-new; it also asserts the exact final quality criterion and absence of authored provenance. `make quick` is the local gate; exact-SHA hosted `make check` must pass unchanged, followed by independent review and acceptance. No Go files or new executable analysis script are needed for this planning change.
