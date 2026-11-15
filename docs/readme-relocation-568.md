# Documentation relocation and agent-rule review (#568)

The implementer briefing and its linked worker protocol are the source of truth
for role rules. The following inventories refer to the parent revision's line numbers.
No README behavior was deleted as stale; existing details were relocated intact,
with relative links adjusted. Introductory wording, duplicate pointers and setup
examples were consolidated in the new README.

## README destinations

| Old lines | Destination | Reason |
| --- | --- | --- |
| 1–20, 41–49, 58–63 | [README](../README.md) | Human introduction, prerequisites, setup and board retained/reworded. |
| 21–39 | [Repository runner setup](manual-ci.md#repository-runner-setup) | Working detail moved to its owner. |
| 51–56 | [Project configuration and briefing context](configuration.md#project-configuration-and-briefing-context) | Working detail moved to its owner. |
| 65–91 | [Launcher, builds and installation locks](architecture.md#launcher-builds-and-installation-locks) | Working detail moved to its owner. |
| 93–145 | [Shared and role-specific context](configuration.md#shared-and-role-specific-context) | Working detail moved to its owner. |
| 147–160 | [Progress and command discovery](interfaces.md#progress-and-command-discovery) | Working detail moved to its owner. |
| 162–179 | [Command examples](interfaces.md#command-examples) | Working detail moved to its owner. |
| 181–193 | [Example implementation route](worker-protocol.md#example-implementation-route) | Working detail moved to its owner. |
| 195–223 | [Quota observations and retry behavior](capacity.md#quota-observations-and-retry-behavior) | Working detail moved to its owner. |
| 225–239 | [Role candidates](configuration.md#role-candidates) | Working detail moved to its owner. |
| 240–243 | [Observed CI and approved scope](worker-protocol.md#observed-ci-and-approved-scope) | Working detail moved to its owner. |
| 245–265 | [Local and hosted checks](code-quality.md#local-and-hosted-checks) | Working detail moved to its owner. |
| 272–278 | [Live coordinator entry point](harness-runtime.md#live-coordinator-entry-point) | Working detail moved to its owner. |
| 280–294 | [GitHub request accounting](capacity.md#github-request-accounting) | Working detail moved to its owner. |
| 295–300 | [Inspecting the effective configuration](configuration.md#inspecting-the-effective-configuration) | Working detail moved to its owner. |
| 302–362 | [CLI migration and request encodings](interfaces.md#cli-migration-and-request-encodings) | Working detail moved to its owner. |
| 364–392 | [Sensor observations and configuration](external-schedules.md#sensor-observations-and-configuration) | Working detail moved to its owner. |
| 267–270 | [README docs index](../README.md#read-more) | Existing navigation retained and grouped. |

The onboarding prerequisites link now targets the renamed README heading.

## AGENTS.md, rule by rule

| Old lines / rule | Disposition and reason |
| --- | --- |
| 3: read principles | Retained as a context link. |
| 5: README and architecture before editing | Retained; briefing context pointers now explicitly govern startup. |
| 5–8: help, schema, config reference and owning sources | Retained as pre-briefing navigation. |
| 9: approved issues/manual reconciliation define scope | Moved to [principles](principles.md#scope-boundaries); briefing admission and workflow entry own role guidance. |
| 9: use i247 factory verbs | Removed duplicate; briefing commands and runtime own invocation. |
| 9: Make checks/setup | Retained as repository essentials. |
| 9–10: feature branches, PRs, no ordinary main pushes | Removed duplicate; briefing's worker-protocol route step 2/4 requires a feature branch and PR. |
| 12–13: coordinator observes/assigns/advances; specialists implement/analyse/review/accept independently | Removed duplicate; [principles roles](principles.md#roles), coordinator entry and worker protocol own responsibilities. |
| 13–14: questions to coordinator; user may contact specialists | Removed duplicate; briefing communication owns routing; owner intervention remains in principles. |
| 15: role routes | Retained as context links. |
| 16: one writer per resource/PR body | Removed duplicate; worker protocol step 2 and write-command reference own serialization. |
| 16: release before reassignment | Removed duplicate; briefing links the [release/reassignment reference](task-verbs.md). |
| 17: never revive stopped workers | Removed duplicate; worker protocol step 2 owns this rule. |
| 17: supported publishers, no manual body edits | Removed duplicate; worker protocol steps 3/6 and managed-metadata recovery require the supported commands. |
| 19: configured local check, make quick here | Retained; agrees with briefing validation.local. |
| 19–23: exact-SHA make check, 100% coverage, zero clones/dead code; no threshold weakening/ignores/unused exports/test facades/suppressions/scope evasion | Retained as enforced quality essentials; detailed prohibition also in [quality](code-quality.md#test-behavior-and-boundaries). |
| 24–25: owning functions/CLI, controlled process/filesystem/clock, real behavior/observed failures | Moved to [quality](code-quality.md#test-behavior-and-boundaries); engineering guidance beyond startup. |
| 26: avoid real Make/build/network except wiring smoke | Moved to the same quality section; test design belongs there. |
| 27: mocks exercise real decisions, no parallel test implementation | Moved to the same quality section; test design belongs there. |
| 29: trusted startup identity, not payload | Moved to [architecture](architecture.md#side-effect-and-identity-boundaries); briefing authority/identity and task-verbs own operational identity. |
| 30: enforce roles/ownership/transitions | Moved to the same architecture section; describes implementation responsibility. |
| 30–32: exact revision, independent review/acceptance, no self/coordinator evidence | Removed duplicate; briefing validation.ci and worker protocol steps 6–8 own evidence. |
| 32–33: Review prefix and supported assigned decision | Removed duplicate; [worker protocol example](worker-protocol.md#example-implementation-route) and task-verbs retain both requirements. |
| 34–35: persist before effects, explicit retry, no exactly-once claim | Moved to architecture's side-effect section; worker protocol/task-verbs own recovery actions. |
| 35: never commit credentials/local state | Retained as pre-briefing repository hygiene. |
| 37: GitHub task source | Moved to principles scope boundaries; briefing workflow entry owns admission. |
| 37: T3 execution/schedules | Moved to principles scope boundaries; README diagram and briefing scheduling explain ownership. |
| 37–39: external digests scoped by #441/principles | Moved to principles scope boundaries; linked from README. |
| 39–40: no integrations/routing heuristics/agent loop/UI without requirement | Moved to principles scope boundaries; retains scope without embedding role rules at startup. |
| 41: unknown capacity stays unknown | Moved to principles scope boundaries; capacity docs own observation semantics. |

CLAUDE.md remains a symlink to AGENTS.md. All its resulting documentation links
are checked by the documentation drift gate; no separate content or link rewrite
is needed.
