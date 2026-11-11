# Legacy runtime retirement — issue26

One bounded read-only reconciliation on2026-11-11 inspected these exact databases:

- `/media/blitz/hdd/development/project-24-7/.state/ide-acceptance.sqlite`: one stopped read-only dialogue/context acceptance task, one ended assignment, no evidence.
- `/media/blitz/hdd/development/project-24-7/.state/iteration-context.sqlite`:11tasks,49assignments,6verification records, no active assignments. Two unstopped unfinished tasks have neither revision nor evidence: `prototype-owner-03` (`1e5b807f-0db7-406f-810a-cad1eeedf810`), configured role routing, already represented by GitHub14; and `prototype-owner-06` (`1b6b24d6-8e59-4bce-b8b3-c1fdc41c5a1a`), live self-hosting/recovery ergonomics, represented by GitHub13/15.

Stopped task04 retained historical SQLite bootstrap work/check/review on
`f8c352370bd046e0c2be9cc31e926dc78513be2d`; that runtime is superseded by the
GitHub workflow. The stopped issue/PR preparation task has no evidence and proposed
the obsolete dual-store design. All remaining tasks are done. Comparing the bounded
GitHub issue inventory and current issue8 requirements found no unique unfinished
implementation/evidence fact requiring transfer. This record is a disposition,
not an imported task, new assignment or acceptance claim.

The cleanup owner did not delete either database, create an archive, restart any
worker or write GitHub state. Root owns exact-path deletion after reviewing this
reconciliation. Runtime Store/Factory, duplicate readiness engine, legacy tool
calls, both MCP entrances and transport-only dependencies are removed. Shared
GitHub schemas, authorization, revision/cycle/ownership/retry guards, capacity and
configured verification remain. Existing historical specification/evidence docs
are provenance, not required operating navigation.
