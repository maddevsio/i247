.PHONY: help setup build typecheck lint test duplicates deadcode specs check demo mcp context-get capacity ci-status verify

CONFIG ?= examples/factory.yaml
DB ?= .state/factory.sqlite
ROLE ?= coordinator
SESSION ?= operator
PROJECT ?=

help:
	@printf '%s\n' 'project-24-7 commands' '  make setup       Install pinned dependencies' '  make check       Required complete quality gate' '  make test        Tests and 100% coverage gate' '  make duplicates  Zero JSCPD findings' '  make deadcode    Zero dead-code findings' '  make verify TASK=id REVISION=sha CHECK=quality CHECKOUT=path ROLE=id SESSION=id  Run configured verification' '  make specs       Validate OpenSpec requirements' '  make build       Compile runtime' '  make demo        Run lifecycle demonstration' '  make mcp         Start role-bound MCP stdio server' '  CONFIG=path DB=path ROLE=id SESSION=id configure runtime commands'
	@printf '%s\n' '  make context-get ROLE=id PROJECT=id [CONFIG=path]  Read-only specialist bootstrap' '  make capacity [CONFIG=path]  Advisory command-backed capacity snapshot' '  make ci-status SHA=full-sha [RUN=id]  Direct GitHub CI snapshot (MODE=head or pr-merge PR=id RUN=id)' '  make pr-status PR=N FORMAT=markdown|json  Read-only PR readiness' '  make pr-status-update PR=N  Explicit managed-section publisher' '  make task-status ISSUE=N FORMAT=markdown|json  Read-only actionable GitHub task status'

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
ci-status:
	@$(MAKE) --no-print-directory build >&2
	@node dist/main.js --config "$(CONFIG)" ci-status --sha "$(SHA)" --run "$(RUN)" --mode "$(MODE)" --pr "$(PR)"

# Named configured Make target only; no caller-supplied command or arguments.
verify:
	@$(MAKE) --no-print-directory build >&2
	@node dist/main.js --config "$(CONFIG)" --db "$(DB)" --role "$(ROLE)" --session "$(SESSION)" --task "$(TASK)" --revision "$(REVISION)" --check "$(CHECK)" --checkout "$(CHECKOUT)" verify

FORMAT ?= markdown

.PHONY: pr-status pr-status-update
pr-status pr-status-update:
	@test -n "$(PR)" || { echo 'requires PR=number' >&2; exit 1; }
	@$(MAKE) --no-print-directory build >&2
	@node dist/main.js --config "$(CONFIG)" --project "$(if $(PROJECT),$(PROJECT),sample)" --pr "$(PR)" --format "$(FORMAT)" $@

ISSUE ?=
.PHONY: task-status
task-status:
	@test -n "$(ISSUE)" || { echo 'requires ISSUE=number' >&2; exit 1; }
	@$(MAKE) --no-print-directory build >&2
	@node dist/main.js --config "$(CONFIG)" --project "$(if $(PROJECT),$(PROJECT),sample)" --issue "$(ISSUE)" --format "$(FORMAT)" task-status
