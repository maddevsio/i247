# CLI audit for issue 442

This records the bounded AC-01/AC-02 delivery and remaining work.

### Hidden defaults and decisions

| Default / overlap | Decision and evidence |
| --- | --- |
| task-new omitted state → auto → READY | Fixed: explicit state in request schema and owning function; omission test proves no GitHub calls. Existing ready/auto/backlog tests retained. |
| task-edit omitted state | Already refused by owning admission; retain existing omission/current-state tests. |
| command-help omitted role → coordinator | Fixed: explicit role required in schema and owning handler; CLI regression test. |
| capacity omitted role/session → configured coordinator/operator | Retained read-only compatibility behavior; no task transition or publication. Explicit identity cleanup remains a follow-up decision. |
| handover omitted subcommand → read | Retained safe read default; record remains explicit. |
| harness install/update ref → origin/main; runtime → configured runtime location | Retained documented installation defaults; harness verb explicitly requests mutation. |
| ci-status omitted mode → configured delivery policy | Retained read policy, advertised in help; dispatch is a separate explicit verb. |
| config path, format=text, quiet=false | Retained startup/presentation defaults; no task readiness transition. |
| task native type/priorities/policy defaults | Retained project configuration; no routing heuristics introduced. |
| review/decide; task-update/task-decision; pr-check/task-deliver/pr-status-update compatibility | Retained compatibility, focused help advertises the existing role vocabulary. No evidence of flag usage frequency exists, so flags were not removed on speculation. |

### Entry-point inventory

Every registered verb and its advertised flags was checked against the shared schema/decoder registration. Flags and JSON request decoding share validation; Markdown is limited to the six long-text verbs shown. Text/JSON are registered common formats; this inventory is a source audit, not a claim of executing every domain operation.

| Verb | Advertised request flags/positionals | Markdown body |
| --- | --- | --- |
| adr | `<subcommand> [<id> <replacement-id>] --project id [--config path] [--tag area --status accepted/superseded/deprecated --title text --tags area,...] ` | unsupported; follow-up |
| config | `<subcommand> [--project id] [--config path] [--role id --session actual-thread-id --key path --value yaml] ` | unsupported; follow-up |
| briefing | `--role id --project id [--config path] [--issue N] ` | unsupported; follow-up |
| command-help | `<command> --role id --project id [--config path] ` | unsupported; follow-up |
| task-status | `--project id [--config path] --issue N [--attachments dir] [--format text/json] ` | unsupported; follow-up |
| pr-status | `--project id [--config path] --pr N --issue N [--format text/json] ` | unsupported; follow-up |
| ci-status | `--project id --sha full-sha [--pr N --ref branch --run id --mode identity --wait] ` | unsupported; follow-up |
| ci-dispatch | `--project id --pr number --sha full-sha --ref branch [--lane ordinary/candidate] ` | unsupported; follow-up |
| pr-check | `--project id --role id --session actual-thread-id [--config path] --pr N --issue N [--sha full-sha] ` | unsupported; follow-up |
| task-update | `--project id [--config path] --role id --session actual-thread-id --input-file operation.json ` | unsupported; follow-up |
| task-decision | `--project id [--config path] --role id --session actual-thread-id --input-file decision.json ` | unsupported; follow-up |
| verify | `--role id --session actual-thread-id --project id --revision full-sha --check quality --checkout path ` | unsupported; follow-up |
| capacity | `[--role id --session thread] [--project id] [--config path] [--format text/json/html] ` | unsupported; follow-up |
| capacity-reset | `--project id --provider name --role id --session id [--retry] ` | unsupported; follow-up |
| pr-status-update | `--project id --role id --session actual-thread-id [--config path] --pr N --issue N [--prose-file path --expected-body-hash sha256] ` | unsupported; follow-up |
| task-deliver | `--project id --role id --session actual-thread-id [--config path] --pr N --issue N --sha full-sha ` | unsupported; follow-up |
| task-triage | `--project id --role id --session actual-thread-id --issue N --action reprioritize/restart/split/keep --reason text ` | unsupported; follow-up |
| task-assign | `--project id --role id --session actual-thread-id --issue N --target-role id --target-session thread [--format json] ` | unsupported; follow-up |
| task-reconcile | `--project id --role id --session actual-thread-id --issue N [--format json] ` | unsupported; follow-up |
| task-start | `--project id --role id --session actual-thread-id --issue N [--format json] [--checkout path] ` | unsupported; follow-up |
| task-impl | `--project id --role id --session actual-thread-id --issue N --pr N --summary text [--notes text] [--ac-evidence json] [--format json] [--checkout path] ` | summary |
| review | `--project id --role id --session actual-thread-id --issue N --pr N --verdict approve/changes --notes path [--format json] [--checkout path] ` | text |
| decide | `--project id --role id --session actual-thread-id --issue N --pr N --verdict configured-verdict --notes path [--format json] [--checkout path] ` | text |
| task-release | `--project id --role id --session actual-thread-id --issue N --target-role id [--format json] ` | unsupported; follow-up |
| deliver | `--project id --role id --session actual-thread-id --issue N --pr N [--format json] ` | unsupported; follow-up |
| task-new | `--project id --role coordinator/supervisor --session actual-thread-id --title text --input-file file.md --state ready/auto/backlog [--priority name --type Task --parent #N --depends #N,#M --blocks #N --found-in #N --dry-run --format text/json] ` | text |
| task-ready | `--project id --role coordinator --session actual-thread-id --issue N [--config path] [--format json] ` | unsupported; follow-up |
| task-cleanup | `--project id --role id --session actual-thread-id --issue N [--format json] [--checkout path] ` | unsupported; follow-up |
| task-edit | `--project id --role coordinator/supervisor --session actual-thread-id --issue N --state auto/backlog [--input-file file.md --priority name --type name --parent #N/— --depends #N,#M/— --blocks #N/— --found-in #N --dry-run --format text/json] ` | text |
| handover | `--project id --role id --session thread [--text text] ` | unsupported; follow-up |
| deliver-queue | `--project id --role coordinator --session thread [--max n] ` | unsupported; follow-up |
| board | `--project id [--config path] [--format text/json/html] ` | unsupported; follow-up |
| finding | `--project id --role id --session actual-thread-id --class class --title text [--input-file file.md --problem text --row N --status fixing/verifying/closed --fixed-by #N --format json] ` | text |
| harness-install | `[--runtime path] --config path [--ref origin/main] ` | unsupported; follow-up |
| harness-update | `[--runtime path] --config path [--ref origin/main] ` | unsupported; follow-up |
| harness-rollback | `[--runtime path] --config path [--ref origin/main] ` | unsupported; follow-up |
| github-inventory | `[--format text/json/html] ` | unsupported; follow-up |
| owner-report | `--input-file snapshot.json [--project id] [--format text/json/html] ` | unsupported; follow-up |

### Remaining gaps for follow-up

- All-verb Markdown stdin parity: verbs marked unsupported above need a defined body-free/front-matter contract or a scoped requirement; do not invent body fields.
- Special help / github-call dispatch bypasses the registered request schema; help supports flags and text/JSON catalog but not whole-request stdin.
- Full end-to-end stdin and text/JSON conformance matrix for every verb, including runtime verbs and config/ADR subcommands.
- Dynamic stage recommendations currently come from briefing/task-status; help provides those entry points without live issue/board reads.
- Any removal of compatibility verbs or rarely used flags requires observed usage and migration scope.

