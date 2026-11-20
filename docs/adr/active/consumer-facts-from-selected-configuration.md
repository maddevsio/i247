---
id: "consumer-facts-from-selected-configuration"
title: "Consumer facts come from selected configuration"
status: "accepted"
date: "2026-11-16"
tags: ["configuration", "roles", language-neutral]
decided_by: "Owner through issue 723"
issues: ["https://github.com/maddevsio/i247/issues/723", "https://github.com/maddevsio/i247/issues/722", "https://github.com/maddevsio/i247/issues/145"]
supersedes: []
superseded_by: null
---

## Context

- Finding [#145](https://github.com/maddevsio/i247/issues/145) records a consumer project.
- Its configured role, repository, context documents and findings inventory differ from this installation.
- Its briefing rendered `--role supervisor`, finding #147, this repository's issue #148 and relative product-document paths.
- Internal delivery continues; only the external release is blocked.
- The evidence is targeted, not a certification of every consumer path.
- The [principles](../../principles.md) require fixing the owning source rather than adding a second interface.
- Amendment — extends [operating policy versus protocol constants](operating-policy-and-protocol.md) with selected-project facts.
- Regression — [the consumer smoke](../../../tests/bootstrap/bootstrap.consumer-portability.non-isolated.test.ts) uses renamed roles and an unrelated repository.

- Audit — `src/delivery/github-delivery-verification.ts` warning names issue #148; it must use the selected finding inventory.
- Audit — `src/config/supervisor-guidance.ts` start, cold-start and finding commands name `supervisor`; they must use the configured role id.
- Audit — `src/config/supervisor-guidance.ts` appends to finding #147; discovery must use the board and finding inventory.
- Audit — `src/config/supervisor-guidance.ts` names relative `docs/preflight.md` and `docs/task-verbs.md`; product docs need canonical links.
- Audit — `src/bootstrap/bootstrap-guidance.ts` and `src/bootstrap/communication.ts` name relative product documents; they need canonical links.
- Retained — [repository alias](../../../src/github/repository-alias.ts) for `maddevsio/project-24-7` and `project-24-7:` markers.
- Retained — the `i247` CLI and default role names in universal CLI syntax.
- Retained — the official example URL in `src/output/config-reference-output.ts`.
- Retained — the product migration hint in `src/config/config.ts`.

## Decision

- Universal product facts — the `i247` CLI name and `project-24-7:` protocol markers.
- Universal compatibility — the `maddevsio/project-24-7` legacy alias and canonical product-documentation URLs.
- Selected-project facts — project id, repository, role ids, context paths and finding inventory.
- Selection source — the effective project configuration or the observed runtime.
- Commands — rendered guidance uses the configured role ID and the selected configuration path for portable `--config` invocations.
- Commands — no default installation role name appears as an execution selector.
- Incidents — a safety occurrence points to the selected repository's finding inventory.
- Incidents — the existing `finding` label and `i247 finding` verb are the destination, never a fixed issue number.
- Documentation — official product documentation is linked canonically.
- Documentation — target-project documents stay in the configured context entries.
- Documentation — relative product-document paths are not assumed present in a consumer checkout.
- Installation state — self-hosting issue ids, paths and operational choices stay in this installation's configuration and context.
- Policy ownership — existing config, topology, context and incident machinery own these values.
- Policy ownership — no new policy, store or control is introduced.
- This installation — i247 is one consumer of the product and keeps its self-hosting facts in configuration.
- Delivered boundary — the [policies as code](policies-as-code.md) design describes a unit resolver.
- Delivered boundary — the TypeScript delivery in #671 provides briefing/turn units only.
- Delivered boundary — this decision corrects owning renderers directly and adds no deferred delivery point, plugin or injection framework.
- Coordination — the compact supervisor guidance decision from #722 keeps ownership of its checklist wording.
- Coordination — this decision owns only the portability distinction; integration preserves #722 behavior.

## Why

- A consumer cannot infer this installation's roles, issues or checkout layout.
- Product docs and target-project docs have different owners and destinations.
- Rendering from effective configuration keeps one source and avoids copied consumer command sets.
- Protocol markers, aliases and official product links must survive the correction.
- Blind replacement would break persisted evidence and compatibility.

## Consequences

- Audit — delivery verification, communication, bootstrap guidance and supervisor guidance change only where they assert selected-project facts.
- Audit — the [rename inventory](../../rename-inventory.md) still classifies deliberate compatibility strings.
- Regression — an unrelated consumer with renamed roles and custom topology exercises startup, rendered commands and incident routing.
- Regression — that consumer uses `PRODUCT.md`/`handbook` context and its own repository, with no copied internal docs or issue ids.
- Retained — the [repository alias](../../../src/github/repository-alias.ts) and protocol markers are unchanged.
- Retained — the product CLI and official configuration example link keep their existing form.
- Release — proof is the exact candidate's local and CI gate plus independent review.
- Release — the result is not a general certification of all consumer paths.

- language-neutral — Go: preserve this decision and its observable contract in Go; replace language-specific internals as needed.
