# Working on Изделие 247

Start with `i247 briefing --role <assigned-role> --project i247 --issue N` using
this installation's trusted CLI. Read its role rules, runtime selection and next
actions; follow its context pointers before editing.

Read [README](README.md), [principles](docs/principles.md) and
[architecture](docs/architecture.md). Role routes are in the
[coordinator guide](docs/coordinator-entry.md) and [worker protocol](docs/worker-protocol.md).
Use `i247 <verb> --help` / `--schema` and `i247 config reference` for syntax.
Owning sources: [example](examples/factory.yaml), [schema](src/config/config.ts),
[CI workflow](.github/workflows/check.yml), [quality rules](docs/code-quality.md).

Work on feature branches and open PRs; never push ordinary changes to main.
Keep one writer per conflicting resource and PR body; release before reassignment.
Review and acceptance must be independent: no self-review or coordinator-authored
worker evidence.

Tests call owning functions or the CLI with controlled process, filesystem and
clock boundaries. Cover real behavior and observed failures, not hypothetical scenarios.
Avoid real Make/build/network except minimal Make wiring smoke. Mocks exercise
real decisions; never add a parallel test-only implementation.

Use Make targets for repository setup/checks. Run the configured local check
(`make quick` here); finished changes require `make check` in exact-SHA CI:
100% statements, branches, functions and lines coverage, zero JSCPD duplicates
and zero dead-code findings. Do not weaken thresholds, add coverage ignores,
scanner suppressions, unused exports, test-only production facades or evade scan scope.
Never commit credentials or local state.
