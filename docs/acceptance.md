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
| Dead-code analysis | Zero findings in full and strict production Knip scans |
| Gate failure probes | Quality agent verified rejection of an injected clone and unused files; probes removed |
| Lead `make demo` | Passed; configured lifecycle reached `done` |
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

## Live T3 acceptance

The lead registered a task and durable launch intent, created an independent
top-level specialist dialog in the factory's T3 project, and bound the returned
thread before allowing execution. The implementer discovered the expected five
tools, claimed its assignment and read 1024 bytes of product context with a
SHA-256 source version. It then recorded a user-directed stop using `task.stop`
and reported back to the coordinating dialog through T3.

The persisted task was stopped, with no evidence, no implementation revision and
no active assignment. This verifies the stop/report path without misrepresenting
an unfinished task as successful implementation. The demo separately verifies
the successful configured lifecycle with explicitly labelled fixture evidence.

Local evidence identifiers: task `afed5ead-85f7-4ee5-8f25-02543211f7cf` and launch
intent `9b25f5b1-3447-47d7-b743-1961197836eb`. The live database is local runtime
state and is not committed.

## Reproduction and final checks

1. Run `make setup`, `make check` and `make demo` in the integrated tree. The gate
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

`check.record` records an agent declaration; it does not execute a command or
prove external CI authenticity. Gate tests establish that the factory requires
the configured records for the current revision, not that an agent's statement
is true. The demo marks its check result as a fixture.

Roles are trusted local process identities selected by the operator at startup.
They cannot be overridden in tool arguments, but an unrestricted external shell
is outside the boundary. SQLite durability does not preserve OS jobs or make
external effects exactly-once. Manual T3 launch/bind is an explicit integration
step; there is no hidden worker executor, scheduler or automatic quota adapter.
