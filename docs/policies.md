# Policies as code

Design for [#610](https://github.com/maddevsio/i247/issues/610), adopted by
[the ADR](adr/active/policies-as-code.md), implemented first in platform
[#628](https://github.com/maddevsio/i247/issues/628). This is a Go design, not
currently supported TypeScript YAML. Existing tools and configuration remain
canonical until each owning slice ports. The [migration inventory](policies-migration.md)
accounts for the existing inputs and pending working-rule changes.

## Unit contract

A unit is declarative metadata plus registered pure evaluation/render functions.
It is not an instruction interpreter. The registry owns definitions; project
configuration supplies values. Public contracts use foundation model values;
platform `policy` imports only foundation/standard library. Domain collectors,
check predicates and delivery adapters are injected by the executable composition
root. Platform never imports task, CI, board, sensors or schedules.

| Field | Contract |
| --- | --- |
| `id` | Stable lowercase slug, unique across the assembled registry. Plugin ids use a project prefix. |
| `version` | Positive integer contract version; incompatible params/output changes increment it. Overrides pin it; no implicit upgrade. |
| `kind` | `rule` guidance, `sensor` observation, `check` projection of an owning tool predicate, or `context` addressed knowledge/pointers. |
| `applies` | Optional `roles`, `stages`, `verbs`, `events` lists: OR within a list, AND across supplied lists. Omission is unrestricted; empty lists are invalid. Resolve coordinator/decision audiences through configured topology, never literal role names. |
| `params` | Named definitions with `type`, `default`, bounds/enum where relevant. Types: boolean, integer, number, string, duration, enum, and homogeneous lists. Every optional value has a default; required values explicitly say `required: true`. Unknown keys and coercion are refused. |
| `deliver` | Nonempty list of typed points: `briefing`, `turn` with verbs, `stage-entry` with stages, `schedule` with schedule ids, `event` with event names. |
| `render` | Registered renderer id, version, deterministic compact/human variants, per-unit maximum bytes. Templates accept declared params and structured fact fields only. No shell, arbitrary expressions, I/O or recursive template evaluation. |
| `until` | Optional typed expiry: `{issueClosed: {repository, number}}` or `{at: RFC3339}`. It is a sunset for advice, not an authorization override. |

Registry metadata also declares `enabled` (default true), integer `order` (default
100), owning slice, and `mandatory` (default false). Mandatory check/integrity
projections cannot be disabled or replaced by project plugins. Actual hard checks
run in their owning verbs irrespective of unit selection or available text budget.
The effective config retains source/version provenance for diagnostics.

Evaluation returns `{id, version, state, facts, references, next}`; state is
`known`, `unknown`, `not-applicable` or, for a check, `pass|fail|unknown`.
Facts carry timestamps, units and source completeness where relevant. Missing
facts never become zero, a pass or permission. Collectors receive filesystem,
process and clock ports with explicit bounds; policy selection does no I/O.

## Composition and configuration

Resolve built-ins embedded in the binary, then the selected target project's
`policies.overrides` by id, then explicitly declared plugin definitions. Overrides
may change enablement, declared params and allowed delivery points, not the unit's
kind, version, mandatory status, predicate or meaning. Conflicting or duplicate
plugin ids refuse; a plugin cannot shadow a built-in. Invalid configuration is
rejected before any external action. A plugin sensor is an argv command returning
validated JSON, with timeout/output bounds, no implicit shell and no authority to
publish task evidence. Human-readable error text is not executable guidance.

Illustrative future root `i247.yaml` fragment (text blocks describe the proposed
schema; today’s TypeScript config validator does not accept these fields):

```text
projects:
  app:
    policies:
      overrides:
        host-load-launch:
          version: 1
          params: { above: 10 }
          deliver:
            - { point: turn, verbs: [task-assign, board] }
            - { point: schedule, schedules: [quotas] }
        bundle-small-tasks:
          version: 1
          enabled: false
      plugins:
        - id: app-build-backlog
          version: 1
          kind: sensor
          command: [app-build-metrics, --json]
          timeout: 5s
          maxOutputBytes: 8192
          schema: build-backlog-v1
          applies: { roles: [coordinator] }
          params: { above: { type: integer, default: 2, min: 0 } }
          deliver: [{ point: turn, verbs: [board] }]
          render: { id: numeric-backlog, version: 1, maxBytes: 180 }
```

#623 discovers the nearest root `i247.yaml` walking upward from cwd; explicit
`--config` selects another file. Relative resources resolve from that config's
root, never the binary directory. No i247 factory operational config is copied
into other targets. Defaults, schemas and renderer assets ship in the binary;
the future `init` subcommand writes the embedded standard template. Generated commands use installed
`i247` on PATH. #627 establishes the invocation/config seams; #628 implements
resolution; #623 finishes distribution and onboarding after the port.

## Delivery and resolver

| Point | Producer and behavior |
| --- | --- |
| Briefing/start | Briefing resolves startup guidance and relevant context pointers. No assignment is granted by reading it. |
| Turn/verb notice | Verb dispatch supplies the current role, stage and verb, then prints selected notices at action time. `sensors.<id>.at` from #606 translates into these points; absence means no action-time notice. Sensor failures remain advisory. |
| Stage entry | Task domain supplies a verified previous/current stage pair after persistence. Resolve for the entering owner once per transition identity; a status read is not a transition. |
| Schedule | Scheduler supplies schedule id, due time and `changed|threshold` condition; sensor domain collects one observation, scheduler delivers selected digests. T3 still owns agent turns. |
| Event | Domain supplies persisted event identity/type, e.g. delivered, CI-failed, returned. Delivery adapter retains its explicit retry/idempotency contract; resolver never publishes. |

Resolver input is a consumer tuple `{project, role, stage?, verb?, point, event?,
schedule?, channel, locale, timezone, budgetBytes}` plus registry, validated
configuration, expiry observations and supplied evaluation facts. Missing stage
or verb cannot match a unit requiring one. Inputs include the clock instant;
no hidden clock, network or global current-role lookup is allowed.

1. Assemble definitions, apply overrides, validate references, and resolve audiences.
2. Exclude disabled/nonmatching delivery and applicability entries. For expiry,
   a known closed issue or reached deadline removes the unit; open retains it.
   Missing/stale issue evidence retains the unit with `expiry unknown`, without
   performing an extra network lookup. Caller defines the observation freshness.
3. Deduplicate by `(id, version)` within this response, merging matched delivery
   reasons and references. Never deduplicate different facts by equal text.
4. Order mandatory projections first, then ascending `order`, then lexical id.
   Evaluate selected units from supplied facts; collect each sensor once per
   invocation and reuse its result for all selected channels/delivery reasons.
5. Render whole units within their byte caps, then admit whole lines within the
   consumer budget. Reserve bytes for mandatory lines and an omission notice.
   Never cut a UTF-8 character, reference, evidence identifier or imperative in half.
   If mandatory output cannot fit, return `budget-too-small` with required size;
   the caller still performs all hard checks. Optional omissions are listed by id
   in structured output; compact text supplies `policies: N omitted; see briefing`.

Byte budgets give a deterministic, conservative context bound independent of model
tokenizers. Consumers may choose bytes from their token allowance; no exact token
count is claimed. Each line has a tested maximum. JSON exposes selected/omitted
ids, matched points and sources, so budget decisions are inspectable. This is
per-response deduplication; persistent schedule/event delivery state belongs to
schedules/notifications, not policy. No expression rules, automatic assignment,
new polling loop or execution engine is introduced.

## Channel rendering

Render the same facts for each destination before transport. Agent compact output
uses stable ids, short references, explicit unknowns and a next action. Human output
uses a short title and readable lines. #614's Telegram variant uses escaped HTML,
one status/remaining-percentage line per provider (ok/low/exhausted emoji), reset
times in the configured IANA timezone, GitHub budget only when low, and `act-now`
only when true. Owner language follows the configured human-reply language; agent
language follows the role's agent language fallback. No translation of ids or
machine evidence. A channel driver chooses compact (T3) or human (Telegram);
explicit channel `format` overrides it only with a supported variant. Invalid
locale/timezone/format is a config error, never host-dependent guessing.

For fixed facts `{codex: {remainingPercent: 45, reset: 2026-11-20T15:45:00Z},
actNow: false}`, compact may be `capacity: codex 45% reset 2026-11-20T15:45Z`;
human English in Europe/Moscow is `Capacity\n🟢 Codex: 45% · resets 20 Nov 18:45`.
The ru human variant uses Russian labels. Renderers escape fact values at the
channel boundary and never leak token files, raw command stderr or credentials.
Notifications #642 owns channel selection/transport; platform output contracts
supply rendering support, and domain descriptors supply fact-specific variants.

## Validation and tests

`i247 config check` validates registry uniqueness/version pins, role/stage/verb/
event/schedule references, params/default types and bounds, required params,
renderer/schema references, plugin process limits, supported formats and `until`.
Report config path + problem + expected correction, using existing diagnostics.
`minBundle > maxBundle` is a unit-owned semantic validation; no second config loader.
Configuration overrides cannot weaken tool authorization or evidence invariants.

Each ported unit must have a golden `input → structured result → rendered line`
for both applicable channels, fixed clock and locale. Cover real threshold edges,
unknown/partial facts, escaped values, expiry and per-unit size limits. Resolver
fixtures exercise role × stage × verb, disabled units, overlapping delivery
points, duplicates, override precedence, ordering, budget overflow and unknown
expiry. Test real predicates and collectors with controlled ports; never a second
test-only policy evaluator. #628 begins with one rule and one sensor golden plus
the consumer resolver test; later owners add each migrated unit's goldens. Keep
100% coverage and all existing duplicate/dead-code gates. This design adds no TS
feature or standalone untested production checker.

## Full example definitions

The following registry definitions use the fields above. Renderer ids name pure
registered functions, whose input/output examples form their initial golden cases.
Role names below stand for resolved configured audiences. Sample thresholds are
project choices, not new gates or claims of existing binary defaults.

```text
id: host-load-launch
version: 1
kind: sensor
enabled: true
order: 20
applies: { roles: [coordinator] }
params:
  above: { type: number, default: 10, min: 0 }
deliver:
  - { point: turn, verbs: [task-assign, board] }
  - { point: schedule, schedules: [quotas] }
render: { id: host-load, version: 1, maxBytes: 180 }
```

#643 collects raw five-minute load and logical CPU count (#606); compare raw
`load5 > above`, not load divided by CPU count. For `{load5: 15.1, cpus: 8}`,
compact is `host load 15.1 / 8 CPU (above 10)` and human is
`Host load\nFive-minute load: 15.1 · 8 CPUs · above 10`.
Windows or failed reads yield `host load unknown`, never synthetic zero.
This unit replaces the unwritten launch rule; it advises, never refuses or
instructs an unconditional load-based launch ban. Same reading/threshold at both points.

```text
id: bundle-small-tasks
version: 1
kind: rule
enabled: true
order: 80
applies: { roles: [supervisor] }
params:
  minBundle: { type: integer, default: 2, min: 2 }
  maxBundle: { type: integer, default: 5, min: 2 }
deliver:
  - { point: briefing }
  - { point: turn, verbs: [task-new, board] }
render: { id: bundle-small-tasks, version: 1, maxBytes: 480 }
```

Input is related approved small-task references and resolved params. Compact:
`bundle-small-tasks: consider 2–5 related small tasks in one task/PR; keep one
commit per original; move originals to backlog with a bundled-into reference;
close originals on delivery.` Human: `Related small tasks\nConsider grouping
2–5 related tasks in one PR, preserving each original's traceability.`
This is supervisor judgment, not a task size classifier or automatic issue writer.
Disabling it suppresses guidance. Task #636 owns its action-time registration;
briefing #640 consumes the same definition, not a copied string.

```text
id: flow
version: 1
kind: sensor
enabled: true
order: 30
applies: { roles: [coordinator] }
params:
  decisionWait: { type: duration, default: 20m }
  deliveryWait: { type: duration, default: 20m }
  readyCount: { type: integer, default: 1, min: 1 }
deliver:
  - { point: turn, verbs: [board, task-assign] }
  - { point: schedule, schedules: [flow] }
render: { id: flow, version: 1, maxBytes: 400 }
```

#643 consumes board observations (#616), including green-without-decision-assignee
age, approved-undelivered age, ready-unassigned count, implementer slots and idle
runner counts. Beyond the configured age, waiting work with available capacity
marks `actNow`; ready work needs at least `readyCount` and a known free slot.
Missing capacity is unknown, not available. Fixture: two green PRs without review
owners for 21m, two idle of four runners and two ready tasks/free slots:
`flow: 2 PRs green >20m without reviewer (#609 #611) · 2/4 runners idle · 2 ready
unassigned · act-now=yes`. Human: `Work waiting\n2 PRs need review: #609, #611.
2 runners idle; 2 tasks ready. Action needed.` No waiting work means no threshold
digest; explicit reads may still report quiet state. Reuse board facts without
extra polling. #616 is already landed: today’s collector uses one
`waitingMinutes` setting and the configured numeric count thresholds; the
separate duration/count params above describe a proposed unit representation.
Runner slots are a board-derived estimate, not a pool-health observation.
#644 owns due/threshold delivery, never assignment.

```text
id: ci-dispatch-before-wait
version: 1
kind: rule
enabled: true
order: 10
applies: { roles: [implementer, coordinator], stages: [ci], verbs: [ci-status] }
params: {}
deliver: [{ point: turn, verbs: [ci-status] }]
render: { id: ci-dispatch-before-wait, version: 1, maxBytes: 260 }
until: { issueClosed: { repository: maddevsio/i247, number: 591 } }
```

For an observed missing-run result with a dispatch hint: compact
`ci-dispatch-before-wait: dispatch once using the exact ci-status hint, then wait
on that SHA; reuse an existing run.` Human: `CI has not started\nRequest CI using
the supplied command before waiting.` Pending/green facts select no redundant
instruction. #632 owns this interim guidance and the durable single-dispatch path.
The #591 expiry illustrates the original workaround: if it is already observed
closed, omit the unit immediately. It never removes the permanent CI checks or
recovery protocol. An unknown issue observation retains advice with expiry unknown.

```text
id: steer-only-urgent
version: 1
kind: rule
enabled: true
order: 40
applies: {}
params:
  urgentPriorities: { type: list, items: string, default: [] }
deliver:
  - { point: briefing }
  - { point: event, events: [agent-message] }
render: { id: steer-only-urgent, version: 1, maxBytes: 440 }
```

Resolve urgent priorities from existing `urgentMessages` switches; don't introduce
a second priority list to maintain. Facts describe message purpose and authorized
sender. Compact: `steer-only-urgent: queue normally; steer for authorized owner
stop, harm prevention, time-critical correction, clogged queue, or configured
urgent-priority task assignment/unblock/report.` Human: `Agent messages\nUrgent
interruptions are reserved for authorized urgent work; ordinary messages queue.`
This is the successor of communication rule `queue`; sender identity and STOP
source rules remain separate units. #642 registers communication guidance; T3
owns delivery. The resolver never sends a message or infers authorization from text.
