# Owned test configuration

`factory.yaml` is controlled test input, validated by the production schema. It
is independent of the factory's operational `i247.yaml`; do not synchronize
it when live roles, profiles, thresholds, labels, outcomes or timing change.
Tests should change the inputs they own and keep exact behavior assertions.
`configuration.ts` and `config-fixture.ts` retain their scenario-specific overrides.
CI wait tests explicitly choose their clock policy.

## Registry sweep for #486

- `main.black-box-smoke.test.ts`: compare built help with the discovered command
  catalog. Replay every owned success recording, require its schema and registered
  verb, and preserve exact request assertions. New verbs do not require unrelated
  recordings. `cli-help`, `cli-request` and registry tests already exercise
  discovered registrations and per-command schemas.
- `cli/cli.adr-task-context.test.ts`: own an accepted and a superseded ADR with
  reciprocal links. Keep exact ID/title and area-filter assertions. ADR validation
  already derives the repository record count from the directory.
- `config/config-cli.check.test.ts`: validate controlled and example configuration
  through the real CLI; keep unknown-key, wrong-type and reference failures strict.
- Both configuration fixture loaders, label and task-status fixture loaders, and
  direct readers in bootstrap/communication, supervisor bootstrap, profile input
  validation, release admission, decision carry-over, PR state labels, task delivery
  and throttle schema tests now read owned configuration. Their exact label,
  outcome, profile, language and threshold assertions remain intact.
- `ci/ci-wait.test.ts`: choose initial delay, cap and deadline explicitly for the
  fake-clock scenarios instead of pinning inherited operational values.
- `github/github-update-ownership.github-rule-refusals.isolated.test.ts`: remove the total
  count of refusal statements; retain the refusal type policy in each module and
  individual behavior/recovery assertions.
- `cli/github-inventory.transport-boundary.test.ts`: scope concrete budget
  fixture/cost assertions to owned inventory rows, including Make entry points.
  A new non-GitHub verb need not add an unrelated GitHub recording.
- Remaining label/outcome lists and counts describe controlled scenarios or owning
  schema defaults. Workflow wiring assertions own their workflow contract. No
  capacity test files were edited.

## AC-01 scratch experiment

Local branch `scratch/486-registry-additions` at `953f980d` contains these
throwaway changes on top of the implementation:

- `src/commands/scratch-probe/entry.ts` registers a new verb through the ordinary
  directory mechanism, with optional project input and a controlled output.
- `docs/adr/active/scratch-registry-probe.md` adds a valid accepted CLI-tagged ADR.
- `src/config/config.ts` adds optional string `scratchProbe`; `i247.yaml`
  sets it to `addition`.

After `make build`, `npx vitest run --coverage=false` exercised 301 files / 2,219
tests. It found the inventory-wide requirement above; 2,218 tests passed. After
fixing that assertion, the final scratch recheck ran:

```sh
npx vitest run --coverage=false tests/main.black-box-smoke.isolated.test.ts \
  tests/cli/github-inventory.transport-boundary.non-isolated.test.ts \
  tests/cli/cli.adr-task-context.non-isolated.test.ts tests/config/config-cli.check.test.ts \
  tests/ci/ci-wait.isolated.test.ts
```

All 5 files / 36 tests passed with the new verb, ADR and schema/config key present.
The scratch additions are excluded from the implementation branch. Coverage is
checked on the implementation by exact-revision CI; the throwaway verb has no
own behavior coverage in this experiment.

## Conflict isolation (#432)

Observed remerge diffs identify two independent edit patterns:

- `1e698cc1` (#371 after #396): CLI stdin capture and subprocess fixture additions
  both extended `main-fixture.ts` imports and its final function. They now live in
  `main-invoke.ts` and `main-process.ts`. CLI config lifetime and refusal assertions
  live in `main-config.ts` and `main-refusal.ts`.
- `c39d786e` and `4652d6b9`: config source selection and unrelated workflow/source
  cleanup both changed `fixture.ts`. The loader is now `configuration.ts`;
  the shared baseline `config-fixture.ts` owns CI/delivery and configured source
  defaults, while policy, readiness and scenario source isolation own modules under
  `configuration/`. Actors, CI identities/evidence, config files, config examples
  and scoped lifetime each have a separate fixture module.

New helpers are imported from their owning module directly. The two original
entry files retain fixed compatibility exports for existing tests; do not extend
them when adding a helper. Existing test imports and assertions stay unchanged.
Existing domain fixtures remain owned by their domains.

Conformance additions have no central append list: `conformance/verbs/<verb>.json`
owns that verb's schema, group and publication flag; `registry.ts` discovers them.
Each recording owns `conformance/fixtures/<first-hex>/<item>.json`, and each scenario owns
`conformance/scenarios/<verb>/<kind>-<name>.json`. Add a file for a new item;
change only the owning file for an existing item. The production command registry
already discovers `src/commands/<verb>/entry.ts`; configuration examples already
have individual files and documentation discovers their marked fragments.

The split preserves all 103 scenarios, 40 schemas, 429 recorded fixture values,
group membership and publication classifications (deep comparison against the
parent revision). Test declarations and assertions are unchanged apart from
imports and references to the newly owning import modules.
