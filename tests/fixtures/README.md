# Owned test configuration

`factory.yaml` is controlled test input, validated by the production schema. It
is independent of the factory's operational `config/i247.yaml`; do not synchronize
it when live roles, profiles, thresholds, labels, outcomes or timing change.
Tests should change the inputs they own and keep exact behavior assertions.
`fixture.ts` and `config-fixture.ts` retain their scenario-specific overrides.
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
- `github/github-update-ownership.github-rule-refusals.test.ts`: remove the total
  count of refusal statements; retain the refusal type policy in each module and
  individual behavior/recovery assertions.
- Remaining label/outcome lists and counts describe controlled scenarios or owning
  schema defaults. Workflow wiring assertions own their workflow contract. No
  capacity test files were edited.
