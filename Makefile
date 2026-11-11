.PHONY: help setup build typecheck lint test duplicates deadcode check check-fast briefing capacity ci-status verify

CONFIG ?= examples/factory.yaml
ROLE ?= coordinator
SESSION ?= operator
PROJECT ?=

help:
	@node --import tsx src/main.ts help

setup:
	@sh scripts/install-dependencies.sh setup

# npm writes this marker only after installing the locked dependency tree.
# Keep installation output off stdout so harness JSON/text stays machine-readable.
.PHONY: dependencies
dependencies:
	@sh scripts/install-dependencies.sh auto

node_modules/.package-lock.json: dependencies

board help build typecheck lint test duplicates deadcode check check-fast briefing capacity ci-status verify pr-status pr-status-update task-status task-update task-decision pr-check task-deliver command-help task-assign task-reconcile task-start task-result review decide task-release task-ready deliver deliver-queue task-new task-edit: node_modules/.package-lock.json

build typecheck lint duplicates deadcode:
	npm run $@

TEST_ARGS ?=
test:
	npm run test -- $(TEST_ARGS)

check:
	npm run check

CHECK_FAST_BASE ?= origin/main
check-fast:
	@node --import tsx src/check-fast-main.ts "$(CHECK_FAST_BASE)"

briefing:
	@test "$(origin ROLE)" != file && test -n "$(ROLE)" || { echo 'briefing requires explicit ROLE=id' >&2; exit 1; }
	@test -n "$(PROJECT)" || { echo 'briefing requires PROJECT=id' >&2; exit 1; }
	@node --import tsx src/main.ts --format "$(FORMAT)" --config "$(CONFIG)" --role "$(ROLE)" --project "$(PROJECT)" briefing

capacity:
	@node --import tsx src/main.ts --format "$(FORMAT)" --config "$(CONFIG)" --role "$(ROLE)" --session "$(SESSION)" capacity

# Explicit candidate identity; optional run and PR merge-ref verification.
SHA ?=
RUN ?=
MODE ?= head
PR ?=
REF ?=
ci-status:
	@node --import tsx src/main.ts --format "$(FORMAT)" --config "$(CONFIG)" --project "$(PROJECT)" ci-status $(if $(filter 1,$(WAIT)),--wait) --sha "$(SHA)" --run "$(RUN)" --mode "$(MODE)" --pr "$(PR)" $(if $(REF),--ref "$(REF)")

# Named configured Make target only; no caller-supplied command or arguments.
verify:
	@test "$(origin ROLE)" != file && test "$(origin SESSION)" != file && test -n "$(ROLE)" && test -n "$(SESSION)" || { echo 'requires explicit trusted startup ROLE and SESSION' >&2; exit 1; }
	@node --import tsx src/main.ts --format "$(FORMAT)" --config "$(CONFIG)" --role "$(ROLE)" --session "$(SESSION)" --project "$(PROJECT)" --revision "$(REVISION)" --check "$(CHECK)" --checkout "$(CHECKOUT)" verify

FORMAT ?= text

.PHONY: pr-status pr-status-update
pr-status pr-status-update:
	@test "$@" != pr-status || test -n "$(PR)" || { echo 'requires PR=number' >&2; exit 1; }
	@node --import tsx src/main.ts --format "$(FORMAT)" --config "$(CONFIG)" --project "$(PROJECT)" --pr "$(PR)" $(if $(ISSUE),--issue "$(ISSUE)") $(if $(filter pr-status-update,$@),$(if $(filter-out file,$(origin ROLE)),--role "$(ROLE)") $(if $(filter-out file,$(origin SESSION)),--session "$(SESSION)")) $(if $(PROSE_FILE),--prose-file "$(PROSE_FILE)" --expected-body-hash "$(EXPECT_BODY_HASH)") $@

ISSUE ?=
.PHONY: task-status
task-status:
	@test -n "$(ISSUE)" || { echo 'requires ISSUE=number' >&2; exit 1; }
	@node --import tsx src/main.ts --format "$(FORMAT)" --config "$(CONFIG)" --project "$(PROJECT)" --issue "$(ISSUE)" task-status

INPUT ?=
.PHONY: task-update task-decision
task-update task-decision:
	@test "$(origin ROLE)" != file && test "$(origin SESSION)" != file && test -n "$(ROLE)" && test -n "$(SESSION)" || { echo 'requires explicit trusted startup ROLE and SESSION' >&2; exit 1; }
	@node --import tsx src/main.ts --format "$(FORMAT)" --config "$(CONFIG)" --role "$(ROLE)" --session "$(SESSION)" --project "$(PROJECT)" --input-file "$(INPUT)" github-call $(if $(filter task-decision,$@),github.decision,github.update)

PROSE_FILE ?=
EXPECT_BODY_HASH ?=
.PHONY: pr-check task-deliver
pr-check task-deliver:
	@node --import tsx src/main.ts --format "$(FORMAT)" --config "$(CONFIG)" --project "$(PROJECT)" --pr "$(PR)" $(if $(ISSUE),--issue "$(ISSUE)") $(if $(SHA),--sha "$(SHA)") $(if $(filter-out file,$(origin ROLE)),--role "$(ROLE)") $(if $(filter-out file,$(origin SESSION)),--session "$(SESSION)") $@

COMMAND ?=
.PHONY: command-help
command-help:
	@node --import tsx src/main.ts --format "$(FORMAT)" --config "$(CONFIG)" --role "$(ROLE)" --project "$(PROJECT)" command-help "$(COMMAND)"

# Node's dependency-free type stripper works even when npm installation fails.
PHASE ?= gates
.PHONY: ci-check
ci-check:
	@node --experimental-strip-types src/ci-runner-main.ts "$(PHASE)"

TARGET_ROLE ?=
TARGET_SESSION ?=
SUMMARY ?=
VERDICT ?=
NOTES ?=
.PHONY: task-assign task-reconcile task-start task-result review decide task-release task-ready deliver
task-assign task-reconcile task-start task-result review decide task-release task-ready deliver:
	@test "$(origin ROLE)" != file && test "$(origin SESSION)" != file && test -n "$(ROLE)" && test -n "$(SESSION)" || { echo 'requires explicit trusted startup ROLE and SESSION' >&2; exit 1; }
	@node --import tsx src/main.ts --config "$(CONFIG)" --role "$(ROLE)" --session "$(SESSION)" --project "$(PROJECT)" --issue "$(ISSUE)" --format "$(FORMAT)" $(if $(filter task-assign task-release,$@),--target-role "$(TARGET_ROLE)") $(if $(filter task-assign,$@),--target-session "$(TARGET_SESSION)") $(if $(filter task-result review decide deliver,$@),--pr "$(PR)") $(if $(filter task-result,$@),--summary "$(SUMMARY)") $(if $(filter review decide,$@),--verdict "$(VERDICT)" --notes "$(NOTES)") $@

TITLE ?=
PARENT ?=
DEPENDS ?=
BLOCKS ?=
STATE ?= auto
DRY_RUN ?=
task_new_quote = '$(subst ','"'"',$(1))'
.PHONY: task-new
task-new:
	@test "$(origin ROLE)" != file && test "$(origin SESSION)" != file && test -n $(call task_new_quote,$(ROLE)) && test -n $(call task_new_quote,$(SESSION)) || { echo 'requires explicit trusted startup ROLE and SESSION' >&2; exit 1; }
	@node --import tsx src/main.ts --config $(call task_new_quote,$(CONFIG)) --project $(call task_new_quote,$(PROJECT)) --role $(call task_new_quote,$(ROLE)) --session $(call task_new_quote,$(SESSION)) task-new --state $(call task_new_quote,$(STATE)) --format $(call task_new_quote,$(FORMAT)) --title $(call task_new_quote,$(TITLE)) --input-file $(call task_new_quote,$(INPUT)) $(if $(PARENT),--parent $(call task_new_quote,$(PARENT))) $(if $(DEPENDS),--depends $(call task_new_quote,$(DEPENDS))) $(if $(BLOCKS),--blocks $(call task_new_quote,$(BLOCKS))) $(if $(DRY_RUN),--dry-run)

.PHONY: board
board:
	@node --import tsx src/main.ts --format "$(FORMAT)" --config "$(CONFIG)" --project "$(PROJECT)" board

.PHONY: task-edit
task-edit:
	@test "$(origin ROLE)" != file && test "$(origin SESSION)" != file && test -n $(call task_new_quote,$(ROLE)) && test -n $(call task_new_quote,$(SESSION)) || { echo 'requires explicit trusted startup ROLE and SESSION' >&2; exit 1; }
	@node --import tsx src/main.ts --config $(call task_new_quote,$(CONFIG)) --project $(call task_new_quote,$(PROJECT)) --role $(call task_new_quote,$(ROLE)) --session $(call task_new_quote,$(SESSION)) task-edit --state $(call task_new_quote,$(STATE)) --format $(call task_new_quote,$(FORMAT)) --issue $(call task_new_quote,$(ISSUE)) --input-file $(call task_new_quote,$(INPUT)) $(if $(DRY_RUN),--dry-run)

.PHONY: handover
handover: node_modules/.package-lock.json
	@test "$(origin ROLE)" != file && test "$(origin SESSION)" != file && test -n "$(ROLE)" && test -n "$(SESSION)" || { echo 'requires explicit trusted startup ROLE and SESSION' >&2; exit 1; }
	@node --import tsx src/main.ts --config "$(CONFIG)" --project "$(PROJECT)" --role "$(ROLE)" --session "$(SESSION)" --format "$(FORMAT)" handover
# Explicit runtime releases; never update automatically during delivery.
HARNESS_RUNTIME ?= $(HOME)/.local/share/project-24-7/runtime
.PHONY: harness-install harness-update harness-rollback
harness-install harness-update harness-rollback: node_modules/.package-lock.json
	@HARNESS_RUNTIME="$(HARNESS_RUNTIME)" node --import tsx src/harness-runtime-main.ts "$@" "$(abspath $(CONFIG))" "$(or $(REF),origin/main)"

.PHONY: deliver-queue
deliver-queue:
	@test -n "$(PROJECT)" -a -n "$(ROLE)" -a -n "$(SESSION)"
	@node --import tsx src/main.ts --config "$(CONFIG)" --project "$(PROJECT)" --role "$(ROLE)" --session "$(SESSION)" $(if $(MAX),--max "$(MAX)") --format "$(FORMAT)" deliver-queue
