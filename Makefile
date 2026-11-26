.PHONY: help setup dependencies build typecheck lint lint-fix test conformance duplicates deadcode health quick check ci-check docs docs-refresh

help:
	@printf '%s\n' 'Repository: make setup | check | quick | conformance | build | update-from-source | typecheck | lint | lint-fix | test | duplicates | deadcode | health | docs | docs-refresh' 'Hosted CI: make ci-check PHASE=identity|plan|install|gates|smoke|conformance|summary' 'Factory commands: i247 --help'

setup:
	@sh scripts/check-prerequisites.sh
	@sh scripts/install-dependencies.sh setup

dependencies:
	@sh scripts/install-dependencies.sh auto

node_modules/.package-lock.json: dependencies

build typecheck lint lint-fix test conformance duplicates deadcode health quick check: node_modules/.package-lock.json

build typecheck lint duplicates deadcode health quick:
	npm run $@

lint-fix: export LINT_FIX_FILE := $(value FILE)
lint-fix:
	@if [ -n "$$LINT_FIX_FILE" ]; then \
		./node_modules/.bin/oxlint --fix -- "$$LINT_FIX_FILE"; \
	else \
		npm run lint:fix; \
	fi

TEST_ARGS ?=
test:
	npm run test -- $(TEST_ARGS)

conformance:
	npm run conformance -- $(TEST_ARGS)

check:
	npm run check

# Dependency-free hosted CI entry point.
PHASE ?= gates
ci-check: export PHASE := $(PHASE)
ci-check:
	@node --experimental-strip-types src/ci/ci-runner-main.ts "$$PHASE"

docs docs-refresh: node_modules/.package-lock.json
	npm run $@

# Override BINDIR for an isolated install or a different directory already on PATH.
BINDIR ?=
.PHONY: install
install: build
	@node --experimental-strip-types --input-type=module -e 'import { installWorkflows } from "./src/runtime/install-workflows.ts"; import { installCli } from "./src/runtime/install-cli.ts"; console.log(installWorkflows(process.cwd())); console.log(installCli(process.cwd(), process.argv[1]))' "$(BINDIR)"

# Project operators verify source releases before activation.
CONFIG ?= i247.yaml
RUNTIME ?=
REF ?= origin/main
.PHONY: update-from-source
update-from-source: export I247_UPDATE_CONFIG := $(value CONFIG)
update-from-source: export I247_UPDATE_RUNTIME := $(value RUNTIME)
update-from-source: export I247_UPDATE_REF := $(value REF)
update-from-source: node_modules/.package-lock.json
	@node --import tsx --input-type=module -e 'import { runtimeRoot, updateRuntime } from "./src/runtime/harness-runtime.ts"; const { I247_UPDATE_CONFIG, I247_UPDATE_RUNTIME, I247_UPDATE_REF } = process.env; updateRuntime("harness-update", I247_UPDATE_RUNTIME || runtimeRoot(), I247_UPDATE_CONFIG, I247_UPDATE_REF)'
