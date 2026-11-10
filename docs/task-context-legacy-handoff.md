# Direction 04 legacy handoff

The new pilot uses GitHub as the sole durable source of production facts.
SQLite remains only for already-running legacy assignments: no mass migration,
no mirroring of new pilot state into SQLite, and no dual authority. This delivery
finishes a bounded legacy interface and does not establish pilot readiness.
The single pilot owner owns GitHub task/status, managed issue/PR projection,
versioned templates and realistic examples. This change creates no template
framework, task-source adapter or migration.

Reusable commits (before this scope-only handoff commit):

- `a9d138dcba37ea32ab67f4b14e0eef31c009377a`: baseline/selected-task bootstrap,
  bounded status/action envelope, supervisor/reportTo routing, stale/missing
  runtime rebuild and clean JSON stdout, tests/docs and measured operator smoke.
- `203f0404a60972ce34fcd200f000282567f5f82a`: consume the shared pure readiness
  helper, cycle-labelled projection, reject mismatched assignment cycles,
  read-only legacy normalization and real same-SHA rework regression.
- Dependency `31a7a65f0a71c5f062425f625783ac3b34554a22` is direction 05's cycle guard
  and pure helper, authored and independently owned by 05. No helper is copied.

The transferable contract is one bounded JSON document (16384 UTF-8 bytes),
explicit source/config/task/assignment references, objective and current
revision/version/workCycle, owner/nextAction, transition requirements and latest
per-kind evidence references labelled by revision/cycle. `reportTo` routes routine
results to the coordinator; `deliveryAuthority` separately routes scope, product
acceptance and external rights. Baseline ROLE+PROJECT requires no task or DB.
Selecting these values grants no runtime identity or authority.

The SQLite-specific source is `src/production-context.ts`: existing DB read-only,
one transaction, up to 21 project records read/20 emitted plus truncation, no
audit/history query. The pilot owner should replace this source boundary with
GitHub facts, rather than maintain both sources for one pilot task. `status` is a
compact state projection; `next` narrows it to owners, transition candidates and
evidence. Oversized output fails before stdout; TASK narrows project output.

Both projections consume `evidenceReadiness(task, { requires })` from
`src/domain/readiness.ts`, also used by Factory transitions. Legacy missing cycles
are one without read-side mutation. Retained historical evidence does not satisfy
a newer cycle. `evidenceSatisfied` is an evidence-only diagnostic; content and
authority readiness remains `unverified`. The existing independent acceptor owns
content verdicts, and the coordinator follows only live verified permitted steps.

Validation includes baseline/no DB creation, task/assignment selector failures,
wrong stage/project/cycle, bounded output, real adjacent lifecycle plus same-SHA
rework, legacy read-then-write ownership, latest failed checks and revision
changes. The integrated gate passed 100% statements/branches/functions/lines,
zero JSCPD clones and dead-code findings before this documentation-only boundary
update. Final exact-revision gate/evidence accompanies the PR. Measurements are
in `docs/task-context-measurements.json`; they are single local samples, not
performance guarantees.

Risks: current commands still read legacy SQLite and must not be used as the
pilot's source; snapshots can become stale immediately; a candidate with satisfied
evidence is not a product-readiness verdict. No pilot completion, acceptance,
merge or hosted-CI success is claimed by this handoff.
