> Historical prototype record. SQLite/MCP operations below are retired. Use README.md and `make help` for the supported CLI.

# Prototype acceptance

## Criteria

The accepted scope is a configurable process service around T3, independent
specialist dialogs, role-specific tools, durable state and revision-bound
verification. Task-source selection, automatic T3 integration and quota-provider
selection remain deferred. Requirements are recorded in the active OpenSpec
change; this file records verification rather than adding product scope.

## Verification record

Snapshot: 2026-11-10. Independent review, live IDE acceptance and the final
post-hardening quality gate passed.

| Check | Result to date |
| --- | --- |
| Independent reviewer `make check` | Passed: typecheck, lint, tests, scanners, build and strict OpenSpec validation |
| Unit and integration suite | 48 tests passed after observer-capability and runtime-lookup hardening |
| Coverage | 100%: 355/355 statements, 113/113 branches, 92/92 functions and 311/311 lines |
| JSCPD | Zero findings across 17 authored source/test files |
| Dead-code analysis | Zero findings in the original full and strict production scans (prototype baseline) |
| Gate failure probes | Quality agent verified rejection of an injected clone and unused files; probes removed |
| Historical lead `make demo` | Passed at the prototype snapshot; configured lifecycle reached `done`. The command has since been retired. |
| Live T3 top-level launch and factory binding | Passed; bound before specialist execution |
| Dependency audit | Zero runtime findings; 10 moderate development findings in the pinned lint dependency chain |
| Final `make check` after observer-capability hardening | Passed all gates; impossible observer context capability rejected |
| Final independent recheck | Passed; inherited prototype keys are rejected without state writes |

The quality metrics above are actual reviewer results, not a waiver for later
edits. Repeat the complete gate after later runtime changes. No coverage exception
or scanner suppression was introduced. Review found and fixed a runtime lookup
defect: inherited keys such as `constructor`, `__proto__` and `toString` cannot
stand in for configured projects, processes, roles or transitions. Regression
tests verify rejection without production-state writes.

## Startup and JSCPD iteration

Implementation verification: `make check` passed with 54 tests, 100% of
379 statements, 133 branches, 97 functions and 329 lines, zero JSCPD clones
(20 analyzed files) and zero JSCPD dead-code findings (22 analyzed files).
Independent review of this iteration is a separate pending process step; the
prototype's earlier review above is not acceptance of these new changes.

The real Make subprocess bootstraps a configured `worker` role with only
`ROLE`, `PROJECT` and optional `CONFIG`, producing valid bounded JSON without
opening or creating a runtime database. Tests cover the standard no-extra-context
baseline, arbitrary role names, process evidence rules, unknown/inherited keys,
missing selectors, attempted DB/session/free-prompt arguments (including empty
DB/session strings found during independent review) and UTF-8 output
size rejection. Existing lifecycle/restart/ownership/invalid-transition tests
remain mandatory and pass unchanged.

Coordinator role tests cover topology-based selection after rename, exclusion
of coordination duties from specialists/observers, native owned wakeup setup,
schedule ID persistence/reuse/cleanup, registration versus delivery/receipt,
ticks or agent replies triggering SQLite overview/readiness/blocker-owner checks,
state-machine advancement, short reproducible specialist handoffs and user holds.
No real schedule was created, no runtime scheduler state was added and no
completion polling was introduced. The accepted Fleet salvage is included as
provenance; its broader proposed overlay is not implemented.

The dead-code gate runs the pinned JSCPD 5.4.3 binary with `--dead-code`,
`--exit-code 1` and `--fail-on-empty`, using a separate root-scan config.
Tests exercise those exact configured flags against an empty scan (exit 1), a
reachable entry fixture (exit 0), and an added orphan source (exit 1). The scan
includes tests, entry exports and all categories without confidence threshold
relaxation or per-file suppressions. Static analysis retains JSCPD's documented
confidence and language limitations; zero findings does not prove unreachable
code is impossible. The duplicate gate remains independent.

The iteration uses manual `task.create`, specialist claim and revision-bound
work/check declarations in an ignored local database. The check declaration is
recorded only after a real `make check`; no automatic executor or T3 adapter is
claimed. A subsequent reviewer must use the newly implemented bootstrap and
record their own exact-revision review.

## Live T3 acceptance

The lead registered a task and durable launch intent, created an independent
top-level specialist dialog in the factory's T3 project, and bound the returned
thread before allowing execution. The implementer discovered the expected five
tools, claimed its assignment and read 1024 bytes of product context with a
SHA-256 source version. It then recorded a user-directed stop using `task.stop`
and reported back to the coordinating dialog through T3.

The persisted task was stopped, with no evidence, no implementation revision and
no active assignment. This verifies the stop/report path without misrepresenting
an unfinished task as successful implementation. At the prototype snapshot, the
now-retired demo separately exercised the successful configured lifecycle with
explicitly labelled fixture evidence.

Local evidence identifiers: task `afed5ead-85f7-4ee5-8f25-02543211f7cf` and launch
intent `9b25f5b1-3447-47d7-b743-1961197836eb`. The live database is local runtime
state and is not committed.

## Reproduction and final checks

1. Run `make setup` and `make check` in the integrated tree. The gate
   must include typechecking, lint, tests, all four 100% coverage thresholds,
   zero duplication, zero dead code, build and strict OpenSpec validation.
2. Use CLI manual intake and reopen the database to inspect persisted state.
3. Connect a real MCP stdio client; verify role-filtered discovery and rejection
   of unavailable tools, malformed payloads and forged identity fields.
4. Exercise competing claims, assignment ownership, stale task versions,
   evidence invalidation after revision changes, and independent review.
5. Verify bounded context reads, source hashes and rejection of project escapes.
6. Request a durable launch intent, create an independent top-level dialog using
   actual T3 tools, bind the returned thread, and record its structured outcome.
7. Confirm that an unconnected capacity source returns unknown and no task source
   or quota integration is advertised as implemented.

## Interpretation and limitations

Scoped delivery update: the explicitly delegated root product owner accepted
PR #2 at `b90c80d906278f0fc6dd1aec710d3cc611ec4211`. The coordinator performed
an expected-head guarded merge without admin/bypass, then fast-forwarded local
main to `9853bb9`. The empty hosted check rollup was recorded as absent; the
owner accepted the independently confirmed local gates (54 tests, 100% all four
coverage dimensions, zero duplication/dead code). This was delegated acceptance,
not an asserted human action. The existing owner-bound T3 alarm was updated by
the coordinator to retain that mandate and the six approved manual tasks.

The scoped-owner implementation tests verify optional strict configuration,
project isolation, user fallback, unchanged role capabilities and explicit
exact-task/revision, real-gate and guarded-merge instructions. Schedule storage
and merge execution remain operator responsibilities; instruction text does not
prove runtime enforcement or receipt of an alarm tick.

`check.record` records an agent declaration; it does not execute a command or
prove external CI authenticity. Gate tests establish that the factory requires
the configured records for the current revision, not that an agent's statement
is true. The historical demo marked its check result as a fixture.

Roles are trusted local process identities selected by the operator at startup.
They cannot be overridden in tool arguments, but an unrestricted external shell
is outside the boundary. SQLite durability does not preserve OS jobs or make
external effects exactly-once. Manual T3 launch/bind is an explicit integration
step; there is no hidden worker executor, scheduler or automatic quota adapter.
