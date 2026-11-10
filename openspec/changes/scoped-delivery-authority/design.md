# Design

`projects.<id>.deliveryAuthority` optionally names kind `delegated-product-owner`,
a T3 thread ID and explicit nonempty scope. This trusted configuration is emitted
in startup JSON for every configured role of that project. Missing configuration
falls back to user ownership without inheriting another project's delegation.
Runtime identity, assignment tools and revision evidence remain separate.

Stable instructions require the current approved task, exact independently
reviewed revision, scoped decision-owner acceptance, specialist evidence and real
make check. Merges use expected-head guards without admin or bypass. Missing
hosted checks are absent, not green; use local gates only with explicit owner
acceptance. Owner decisions are recorded as delegated authority, not human acts.

The coordinator stores owner/scope in existing operator alarm context and reuses
its owned alarm on ticks/resume; this change does not create or mutate schedules.
Questions and acceptance packets route to the configured owner. No authority is
invented if scope or evidence is absent. Direct user intervention still wins.

The sample feature process adds acceptance.rework to implementation with no
required evidence. Operators use existing task.advance, preserving ended
assignment records, activation and audit history. A new submitted revision still
invalidates old checks/reviews. CLI regression exercises the complete correction
route against a temporary database; no process-engine or storage change is needed.
