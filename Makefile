.PHONY: help setup build typecheck lint test duplicates deadcode specs check demo mcp context-get capacity ci-status verify

CONFIG ?= examples/factory.yaml
DB ?= .state/factory.sqlite
ROLE ?= coordinator
SESSION ?= operator
PROJECT ?=

help:
	@printf '%s\n' 'project-24-7 commands' '  make setup       Install pinned dependencies' '  make check       Required complete quality gate' '  make test        Tests and 100% coverage gate' '  make duplicates  Zero JSCPD findings' '  make deadcode    Zero dead-code findings' '  make verify TASK=id REVISION=sha CHECK=quality CHECKOUT=path ROLE=id SESSION=id  Run configured verification' '  make specs       Validate OpenSpec requirements' '  make build       Compile runtime' '  make demo        Run lifecycle demonstration' '  make mcp         Start role-bound MCP stdio server' '  CONFIG=path DB=path ROLE=id SESSION=id configure runtime commands'
	@printf '%s\n' '  make context-get ROLE=id PROJECT=id [CONFIG=path]  Read-only specialist bootstrap' '  make capacity [CONFIG=path]  Advisory command-backed capacity snapshot' '  make ci-status SHA=full-sha [RUN=id]  Direct GitHub CI snapshot (MODE=head or pr-merge PR=id RUN=id)' '  make pr-status PR=N FORMAT=markdown|json  Read-only PR readiness' '  make pr-status-update PR=N  Explicit managed-section publisher' '  make task-status ISSUE=N FORMAT=markdown|json  Read-only actionable GitHub task status' '  Worker completion: docs/worker-protocol.md (assignment, INPUT, retry, CI, decisions, delivery)' '  make task-update ROLE=id SESSION=id INPUT=file; make task-decision ROLE=id SESSION=id INPUT=file' '  make pr-check PR=N SHA=full-sha; make task-deliver PR=N SHA=full-sha'

setup:
	npm ci

build typecheck lint test duplicates deadcode specs:
	npm run $@

check:
	npm run check

demo: build
	node dist/main.js --config "$(CONFIG)" demo

mcp:
	@$(MAKE) --no-print-directory build >&2
	@node dist/main.js --config "$(CONFIG)" --db "$(DB)" --role "$(ROLE)" --session "$(SESSION)" serve

context-get:
	@test "$(origin ROLE)" != file && test -n "$(ROLE)" || { echo 'context-get requires explicit ROLE=id' >&2; exit 1; }
	@test -n "$(PROJECT)" || { echo 'context-get requires PROJECT=id' >&2; exit 1; }
	@$(MAKE) --no-print-directory build >&2
	@node dist/main.js --config "$(CONFIG)" --role "$(ROLE)" --project "$(PROJECT)" context-get

capacity:
	@$(MAKE) --no-print-directory build >&2
	@node dist/main.js --config "$(CONFIG)" --role "$(ROLE)" --session "$(SESSION)" capacity

# Explicit candidate identity; optional run and PR merge-ref verification.
SHA ?=
RUN ?=
MODE ?= head
PR ?=
REF ?=
ci-status:
	@$(MAKE) --no-print-directory build >&2
	@node dist/main.js --config "$(CONFIG)" ci-status --sha "$(SHA)" --run "$(RUN)" --mode "$(MODE)" --pr "$(PR)" $(if $(REF),--ref "$(REF)")

# Named configured Make target only; no caller-supplied command or arguments.
verify:
	@$(MAKE) --no-print-directory build >&2
	@node dist/main.js --config "$(CONFIG)" --db "$(DB)" --role "$(ROLE)" --session "$(SESSION)" --task "$(TASK)" --revision "$(REVISION)" --check "$(CHECK)" --checkout "$(CHECKOUT)" verify

FORMAT ?= markdown

.PHONY: pr-status pr-status-update
pr-status pr-status-update:
	@test -n "$(PR)" || { echo 'requires PR=number' >&2; exit 1; }
	@$(MAKE) --silent --no-print-directory dist/main.js >&2
	@node dist/main.js --config "$(CONFIG)" --project "$(if $(PROJECT),$(PROJECT),sample)" --pr "$(PR)" --format "$(FORMAT)" $(if $(CONTRACT),--contract "$(CONTRACT)") $(if $(PROSE_FILE),--prose-file "$(PROSE_FILE)" --expected-body-hash "$(EXPECT_BODY_HASH)") $@

ISSUE ?=
.PHONY: task-status
task-status:
	@test -n "$(ISSUE)" || { echo 'requires ISSUE=number' >&2; exit 1; }
	@$(MAKE) --silent --no-print-directory dist/main.js >&2
	@node dist/main.js --config "$(CONFIG)" --project "$(if $(PROJECT),$(PROJECT),sample)" --issue "$(ISSUE)" --format "$(FORMAT)" task-status

# Reuse generated runtime only while every authored TypeScript input is current.
dist/main.js: $(shell find src -type f -name '*.ts') tsconfig.build.json tsconfig.json package-lock.json
	@npm run build >&2

INPUT ?=
.PHONY: task-update task-decision github-mcp
task-update task-decision github-mcp:
	@test "$(origin ROLE)" != file && test "$(origin SESSION)" != file && test -n "$(ROLE)" && test -n "$(SESSION)" || { echo 'requires explicit trusted startup ROLE and SESSION' >&2; exit 1; }
	@$(MAKE) --silent --no-print-directory dist/main.js >&2
	@node dist/main.js --config "$(CONFIG)" --role "$(ROLE)" --session "$(SESSION)" $(if $(filter github-mcp,$@),github-serve,--input-file "$(INPUT)" github-call $(if $(filter task-decision,$@),github.decision,github.update))

CONTRACT ?=
PROSE_FILE ?=
EXPECT_BODY_HASH ?=
.PHONY: pr-check task-deliver
pr-check task-deliver:
	@test -n "$(PR)" || { echo 'requires PR=number' >&2; exit 1; }
	@$(MAKE) --silent --no-print-directory dist/main.js >&2
	@node dist/main.js --config "$(CONFIG)" --project "$(if $(PROJECT),$(PROJECT),sample)" --pr "$(PR)" --format json $(if $(CONTRACT),--contract "$(CONTRACT)") $(if $(SHA),--sha "$(SHA)") $@
