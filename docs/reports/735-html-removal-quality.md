# Standalone HTML removal: quality correction (#735)

The first complete-removal `make quick` at `2a91dfea` failed at the duplicate
gate after organization/docs, ADR, typecheck and lint passed. These are the seven
exact clone rows emitted by that run (paths are printed relative to the scanner
roots):

```text
capacity/capacity-reset-store.ts:3-10 ~ bootstrap/owner-report.test.ts:1-8 (renamed)
bootstrap/owner-report.test.ts:2-12 ~ config/policy-resolve.check-cli.test.ts:3-13 (renamed)
cli/cli-request.test.ts:4-10 ~ runtime/retry-command.admission.test.ts:1-7 (renamed)
config/ config-reference.test.ts:5-12 ~ operational-values.operational-config.test.ts:9-16 (renamed)
config/config-reference.test.ts:1-8 ~ policy/turn-notices.test.ts:1-8 (renamed)
config/config-reference.test.ts:2-10 ~ sensors/action-sensors.test.ts:1-9 (renamed)
delivery/github-delivery-snapshot.test.ts:3-10 ~ github/github-process.capacity-cli.test.ts:3-10 (renamed)
```

All seven matches are import/setup blocks. They do not establish duplicated
product behavior. The namespace-only qualification in `3e332bc7` altered token
shape; it is not a DRY improvement and is superseded by the ownership changes
below. No scanner scope, threshold, identifier policy or suppression changed.

## Owning changes

| Responsibility | Current owner and reason |
| --- | --- |
| Request decoding and trusted selectors | `tests/cli/cli-request.test.ts` retains decoding, malformed/mixed input and identity checks. |
| Stdin/process boundary | The stdin cases in `tests/cli/cli-request.test.ts` retain the real CLI stdin/output and sanitized refusal checks. |
| Command schema contract | `tests/cli/command-schema.test.ts` owns schema generation, request-mode agreement and configured verdicts. Config files now have explicit per-test cleanup instead of a shared unrelated barrel dependency. |
| Output schema | `tests/cli/command-output-schema.test.ts` owns the existing additive/required output-field checks. |
| Removed format admission | `tests/cli/cli-formats.test.ts` owns the HTML flag/schema/JSON refusal regression. |
| Schema traversal versus rendering | `tests/config/config-reference.test.ts` owns traversal/defaults; `tests/output/config-reference-output.test.ts` owns retained text/Markdown rendering and CLI validation. Loader/store spies remain scoped to the independence test. |
| JSON file lifetime | `tests/fixtures/input/json-file.ts` shares actual serialization, filesystem creation, update and cleanup across schema, format and saved-report tests. It does not parse or decide requests. |
| Saved report facts | `tests/fixtures/output/owner-report.ts` owns the report payload; both saved-report success and refusal cases consume it. The checks call the real CLI and retain the no-observation budget. |
| Obsolete renderer type | Removed the unused production `OwnerReport` type after deleting its HTML consumer. |
| Redundant test imports | Combined the two existing Vitest imports in the capacity CLI test; no capacity behavior changed. |

The moved assertions remain in the test suite. No new production test facade,
parallel implementation, replacement HTML UI or compatibility renderer exists.
The only DRY claim here is shared JSON fixture I/O and lifetime; import formatting
alone is not presented as deduplication. Inspect the correction against the first
complete-removal revision with `git diff 2a91dfea HEAD -- src/bootstrap/owner-report.ts tests`.

## Preserved evidence

Both complete local logs remain in the worker's ignored `.state/` directory;
they are not committed as product artifacts. Intermediate targeted gate failures
also remain in the T3 tool transcript. The hashes below identify the preserved
full logs; the prior successful quick and hosted run do not prove a later SHA.

- `.state/735-quick.log`: SHA-256 `1d26650b5b129b1dbebb9f8a164a970093a05ddaa4dd04dfa9ae11cd680dcdae`.
- `.state/735-quick-3e332bc7.log`: SHA-256 `36781fb4864ddcde6467a5bedf6c3126b233e14f42809e595ee9e87a514c8c6d`.

The PR Evidence must identify the corrected SHA's targeted duplicate/dead-code
results, owning consumer tests, mandatory one-worker quick and hosted CI.
Independent review must assess the ownership boundaries and retained assertions,
in addition to the HTML removal scope.
