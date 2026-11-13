.PHONY: setup dependencies build typecheck lint test duplicates deadcode health check ci-check references

setup:
	@sh scripts/check-prerequisites.sh
	@sh scripts/install-dependencies.sh setup

dependencies:
	@sh scripts/install-dependencies.sh auto

node_modules/.package-lock.json: dependencies

build typecheck lint test duplicates deadcode health check references: node_modules/.package-lock.json

build typecheck lint duplicates deadcode health references:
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
	@node --experimental-strip-types src/ci-runner-main.ts "$$PHASE"
