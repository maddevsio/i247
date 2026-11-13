.PHONY: help setup dependencies build typecheck lint test duplicates deadcode health quick check ci-check references

help:
	@printf '%s\n' 'Repository: make setup | check | quick | build | typecheck | lint | test | duplicates | deadcode | health | references' 'Hosted CI: make ci-check PHASE=identity|install|gates|summary' 'Factory commands: i247 --help'

setup:
	@sh scripts/check-prerequisites.sh
	@sh scripts/install-dependencies.sh setup

dependencies:
	@sh scripts/install-dependencies.sh auto

node_modules/.package-lock.json: dependencies

build typecheck lint test duplicates deadcode health quick check references: node_modules/.package-lock.json

build typecheck lint duplicates deadcode health quick references:
	npm run $@

TEST_ARGS ?=
test:
	npm run test -- $(TEST_ARGS)

check:
	npm run check

# Dependency-free hosted CI entry point.
PHASE ?= gates
ci-check: export PHASE := $(PHASE)
ci-check:
	@node --experimental-strip-types src/ci/ci-runner-main.ts "$$PHASE"
