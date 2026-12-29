.PHONY: help setup dependencies build typecheck lint lint-fix test conformance duplicates deadcode health quick check ci-check docs docs-refresh

help:
	@printf '%s\n' 'Repository: make setup | check | quick | conformance | build | typecheck | lint | lint-fix | test | duplicates | deadcode | health | placement | docs | docs-refresh | install-from-source | package-check | release' 'Hosted CI: make ci-check PHASE=identity|plan|install|gates|smoke|conformance|summary' 'Factory commands: i247 --help'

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

HOL_REF ?= HEAD
.PHONY: hol
hol: export HOL_REF := $(value HOL_REF)
hol:
	@node --disable-warning=ExperimentalWarning --experimental-strip-types tools/hol/hol-main.ts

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
	@node --experimental-strip-types --input-type=module -e 'import { installCli } from "./src/runtime/install-cli.ts"; console.log(installCli(process.cwd(), process.argv[1]))' "$(BINDIR)"

# Project runtime built and verified from a pinned source revision.
.PHONY: install-from-source update-from-source
install-from-source update-from-source: export CONFIG := $(value CONFIG)
install-from-source update-from-source: export RUNTIME := $(value RUNTIME)
install-from-source update-from-source: export REF := $(value REF)
install-from-source update-from-source: node_modules/.package-lock.json
	@test -n "$$CONFIG" && test -n "$$RUNTIME" && test -n "$$REF" || { printf '%s\n' 'Set CONFIG, RUNTIME and REF for install-from-source.' >&2; exit 2; }
	@node --import tsx --input-type=module -e 'import { installFromSource } from "./src/runtime/verified-runtime.ts"; const { CONFIG, RUNTIME, REF } = process.env; installFromSource(RUNTIME, CONFIG, REF)'

.PHONY: placement
placement:
	@node --experimental-strip-types --input-type=module -e 'import { checkPlacement } from "./src/quality/organisation-placement.ts"; const { errors } = checkPlacement(process.cwd()); if (errors.length) { console.error(errors.join("\n")); process.exitCode = 1; }'

.PHONY: release
release: export I247_RELEASE_VERSION := $(value VERSION)
release: export I247_RELEASE_PR := $(value RELEASE_PR)
release: export I247_RELEASE_DRY_RUN := $(value DRY_RUN)
release: export I247_RELEASE_RUNTIME := $(value RUNTIME)
release: export I247_RELEASE_HEAD := $(value HEAD_SHA)
release: export I247_RELEASE_BASE := $(value BASE_SHA)
release: export I247_RELEASE_MERGE := $(value MERGE_SHA)
release:
	@if [ -n "$$I247_RELEASE_PR$$I247_RELEASE_DRY_RUN$$I247_RELEASE_HEAD$$I247_RELEASE_BASE$$I247_RELEASE_MERGE" ]; then \
		node --experimental-strip-types tools/release/ci-main.ts; \
	else \
		node --experimental-strip-types tools/release/prepare.ts; \
	fi

.PHONY: package-check
package-check: export ARCHIVE := $(value ARCHIVE)
package-check:
	@node --experimental-strip-types --input-type=module -e 'import { sourceInventory } from "./tools/package/package-policy.ts"; import { checkArchive } from "./tools/package/package-archive.ts"; import { execFileSync } from "node:child_process"; import { resolve } from "node:path"; const root = process.cwd(); const archive = process.env.ARCHIVE; if (archive) checkArchive(root, resolve(archive), root, execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim()); else sourceInventory(root);'
