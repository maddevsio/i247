.PHONY: help setup build typecheck lint test duplicates deadcode specs check demo mcp

CONFIG ?= examples/factory.yaml
DB ?= .state/factory.sqlite
ROLE ?= coordinator
SESSION ?= operator

help:
	@printf '%s\n' 'project-24-7 commands' '  make setup       Install pinned dependencies' '  make check       Required complete quality gate' '  make test        Tests and 100% coverage gate' '  make duplicates  Zero JSCPD findings' '  make deadcode    Zero dead-code findings' '  make specs       Validate OpenSpec requirements' '  make build       Compile runtime' '  make demo        Run lifecycle demonstration' '  make mcp         Start role-bound MCP stdio server' '  CONFIG=path DB=path ROLE=id SESSION=id configure runtime commands'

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
