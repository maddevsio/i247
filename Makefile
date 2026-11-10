.PHONY: help setup build typecheck lint test duplicates deadcode specs check demo mcp context-get capacity status next runtime

CONFIG ?= examples/factory.yaml
DB ?= .state/factory.sqlite
ROLE ?= coordinator
SESSION ?= operator
TASK ?=
ASSIGNMENT ?=
PROJECT ?=

help:
	@printf '%s\n' 'project-24-7 commands' '  make setup       Install pinned dependencies' '  make check       Required complete quality gate' '  make test        Tests and 100% coverage gate' '  make duplicates  Zero JSCPD findings' '  make deadcode    Zero dead-code findings' '  make specs       Validate OpenSpec requirements' '  make build       Compile runtime' '  make demo        Run lifecycle demonstration' '  make mcp         Start role-bound MCP stdio server' '  CONFIG=path DB=path ROLE=id SESSION=id configure runtime commands'
	@printf '%s\n' '  make context-get ROLE=id PROJECT=id [TASK=id ASSIGNMENT=id DB=path CONFIG=path]  Read-only specialist bootstrap' '  make status|next ROLE=id PROJECT=id [TASK=id ASSIGNMENT=id DB=path]  Bounded read-only snapshot' '  make capacity [CONFIG=path]  Advisory command-backed capacity snapshot'

setup:
	npm ci

build typecheck lint test duplicates deadcode specs:
	npm run $@

check:
	npm run check

demo: build
	node dist/main.js --config "$(CONFIG)" demo

mcp:
	@$(MAKE) --no-print-directory --silent runtime >&2
	@node dist/main.js --config "$(CONFIG)" --db "$(DB)" --role "$(ROLE)" --session "$(SESSION)" serve

RUNTIME_SOURCES := $(shell find src -type f -name '*.ts')
RUNTIME_OUTPUTS := $(patsubst src/%.ts,dist/%.js,$(RUNTIME_SOURCES))

runtime: $(RUNTIME_OUTPUTS)

$(RUNTIME_OUTPUTS) &: $(RUNTIME_SOURCES) tsconfig.build.json tsconfig.json package.json package-lock.json node_modules/.package-lock.json
	@npm run build >&2

context-get status next:
	@test "$(origin ROLE)" != file && test -n "$(ROLE)" || { echo 'context-get requires explicit ROLE=id' >&2; exit 1; }
	@test -n "$(PROJECT)" || { echo 'context-get requires PROJECT=id' >&2; exit 1; }
	@$(MAKE) --no-print-directory --silent runtime >&2
	@node dist/main.js --config "$(CONFIG)" --role "$(ROLE)" --project "$(PROJECT)" $(if $(strip $(TASK)$(ASSIGNMENT)$(filter status next,$@)),--db "$(DB)") $(if $(TASK),--task "$(TASK)") $(if $(ASSIGNMENT),--assignment "$(ASSIGNMENT)") $@

capacity:
	@$(MAKE) --no-print-directory --silent runtime >&2
	@node dist/main.js --config "$(CONFIG)" --role "$(ROLE)" --session "$(SESSION)" capacity
