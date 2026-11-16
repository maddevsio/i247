# Shared publication contracts

This package registers no CLI verbs. Task and PR owners supply their domain
validation, requirements extraction, history protection and readiness rendering
through `CanonicalStore` and `Projector`. The executable composes those services;
publication imports only foundation and platform contracts.

`Record` values come from decoded, domain-validated JSON (numbers are `float64`).
Helpers mutate only their owned receipt fields, preserving unknown fields in
state, commands and publication records. An absent metadata block reads as an
empty record. `ReplaceBodyState` retains surrounding prose, protects newer schema
versions and accepts the owning history policy as a pruning callback. Its stable
JSON key ordering is not a complete task/PR CLI rendering contract.

`Writer.Write` reserves one repository/issue, reobserves the full issue, PATCHes
only after equality, and verifies exact BODY readback. Composition supplies the
host-wide reservation adapter; unit tests never acquire a real host lock or call
GitHub. The reservation covers preflight through readback and releases on every
outcome. No uncertain mutation is repeated automatically.

`Finisher.Finish` starts from the persisted receipt. A failed projection leaves
the canonical result and original command start intact, records a safe pending
error where possible, and names the same-request retry. Confirmation precedes
command completion. An already completed command causes no extra canonical
write. A decision whose head moved gets the task-impl/review recovery instruction.
`Projector.Confirm` must reject changed facts and candidates; `CanonicalStore.Save`
must validate, render, preflight, persist and verify its canonical readback.

The identity inputs to `CommandReceipt` are original compact JSON in TS property
order. They must not be reconstructed with sorted Go map keys before hashing.

## Controlled evidence

The package tests exercise production functions with fixed time, in-memory state,
scripted transport and a controlled process through the real platform adapter.
No unit test performs filesystem, network, build or Make effects. TestMain checks
for leaked goroutines. The race run covers 100% of publication statements.

| Behavior / branch | Test evidence |
| --- | --- |
| foreign unfinished admission, 30-minute stale boundary, same-owner continuation | TestAdmission |
| oldest pending same-request bypass and specialist comment ownership | TestAdmission, TestCommandHistoryAndOwners |
| stale requirements/cycle, moved/closed/merged PR, missing observation, per-PR cache | TestPendingAndSupersession |
| retained tool identity, legacy selector, recursive/unknown retries | TestStateRecovery |
| unknown metadata, fenced markers, malformed markers, creation placeholder, newer schema | TestBodyRoundTrip, TestMalformedBodies |
| UTF-8 byte cap, pruning, protected overflow, encoding refusal | TestBodyBudgets |
| concurrent change, reservation failure, PATCH failure, unavailable/mismatched readback | TestWriterFailures |
| JSON stdin and shell metacharacters through platform process boundary | TestWriterThroughPlatformProcess |
| safe pending error, original start, confirmation and exact retry | TestFinishExplicitRetry |
| recorded-only, blocked and already-finished outcomes | TestFinishRecordedAndBlocked, TestCompletedReceiptsDoNotWriteAgain |
| every store/projection failure boundary and moved decision head | TestFinishFailures, TestDecisionPublicationFailure |
| private diagnostic redaction and safe changed-field allowlist | TestSafeDiagnostics |

These shared contracts do not switch a public verb to Go or substitute for the
unchanged recorded black-box scenarios of the consuming task and PR slices.

Local timing (race instrumentation, uncached package run): Go reported 1.219s;
wall time including compilation was 5.85s. CLI timing is inapplicable to this
shared-only slice; no public verb is registered here.

Rate-limit adapters retain a cause implementing `RateLimited() bool` through
wrapping. `Finisher` propagates that classification before sanitizing or recording
a pending error, including quota errors encountered during failure recovery.
`TestRateLimitRecovery` uses the real `githubtransport.RateLimit` across projection,
recovery read/save and head observation. `TestPlatformQuotaClassificationBeforeEffects`
proves the real platform client preserves that cause through the publication
writer and releases the reservation before refusal.
`TestRepositoryCompatibility` covers the permanent repository rename without
rewriting retained evidence URLs or accepting similarly named repositories.

Pre-effect contention uses `Busy`, which embeds and unwraps `fault.Refusal` and
exposes `AdmissionBusy() bool` returning true. Only `RefuseUnfinishedCommand` and
`RefusePendingPublication` produce it. The runtime consumer (#633) matches a
consumer-side interface via `errors.As`, reobserving after invocation locks have
been released. `TestBusyClassification` proves refusal exit code 2 survives
wrapping and that publication failures/unknown effects do not carry the marker.

Successor restack: platform `b5ce76d5863de535a7253afd737399238f232df0`
includes the foundation's rich `ports.ProcessRequest`/`ProcessResult` contract.
The controlled process returns captured stdout and an observed exit status through
that contract; the real platform client performs request accounting and quota
wrapping. `make go-lint go-test` passes on this restack (121 tests, 4.822s;
publication statement coverage remains 100%). Per the supervisor's sequencing
decision, the shared JSON decoder request is deferred until after #628 lands.
`decodeObject` retains `json.Unmarshal` semantics and wrapped parse errors using
an explicit success return. No shared contract or peer-owned code is changed.
After #628 merges, rebase onto main before dispatching CI or publishing task-impl.
