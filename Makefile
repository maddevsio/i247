.PHONY: help setup dependencies build typecheck lint test conformance duplicates deadcode health quick check ci-check docs docs-refresh

help:
	@printf '%s\n' 'Repository: make setup | check | quick | conformance | build | typecheck | lint | test | duplicates | deadcode | health | docs | docs-refresh' 'Hosted CI: make ci-check PHASE=identity|plan|install|gates|smoke|conformance|summary' 'Factory commands: i247 --help'

setup:
	@sh scripts/check-prerequisites.sh
	@sh scripts/install-dependencies.sh setup

dependencies:
	@sh scripts/install-dependencies.sh auto

node_modules/.package-lock.json: dependencies

build typecheck lint test conformance duplicates deadcode health quick check: node_modules/.package-lock.json

build typecheck lint duplicates deadcode health:
	npm run $@

quick:
	npm run quick
	$(MAKE) go-lint go-test

TEST_ARGS ?=
test:
	npm run test -- $(TEST_ARGS)

conformance:
	npm run conformance -- $(TEST_ARGS)

check:
	npm run check
	$(MAKE) go-build go-lint go-test go-vuln go-deadcode go-nilaway

# Dependency-free hosted CI entry point.
PHASE ?= gates
ci-check: export PHASE := $(PHASE)
ci-check:
	@node --experimental-strip-types src/ci/ci-runner-main.ts "$$PHASE"

docs docs-refresh: node_modules/.package-lock.json
	npm run $@

# Go migration foundation: the TS build and gates remain mandatory.
.PHONY: go-generate go-build go-test go-lint go-tools go-vuln go-deadcode go-nilaway
GO ?= go
GO_PACKAGES = ./cmd/... ./internal/... ./scripts/...
GO_TOOLS = $(GO) tool -modfile=scripts/go-tools/go.mod

go-generate:
	$(GO) run ./scripts/registry-gen

go-build: go-generate
	$(GO) build -trimpath -o dist/i247-go ./cmd/i247
	@dist/i247-go --capabilities > dist/i247-go-capabilities.json

go-tools:
	$(GO) -C scripts/go-tools mod download

go-lint: go-generate
	$(GO_TOOLS) golangci-lint run --config .golangci.yml $(GO_PACKAGES)

go-test: go-generate
	@mkdir -p dist/go
	$(GO_TOOLS) gotestsum --format testname --jsonfile dist/go/tests.json --junitfile dist/go/tests.xml -- -race -coverprofile=dist/go/coverage.out $(GO_PACKAGES)

go-vuln: go-generate
	$(GO_TOOLS) govulncheck $(GO_PACKAGES)

go-deadcode: go-generate
	@mkdir -p dist/go
	$(GO_TOOLS) deadcode -test $(GO_PACKAGES) > dist/go/deadcode.txt
	@cat dist/go/deadcode.txt
	@test ! -s dist/go/deadcode.txt

go-nilaway: go-generate
	$(GO_TOOLS) nilaway $(GO_PACKAGES)
