.PHONY: help setup build typecheck lint test duplicates deadcode health check briefing capacity ci-status ci-dispatch verify

CONFIG ?= examples/factory.yaml
ROLE ?= coordinator
SESSION ?= operator
PROJECT ?=

help:
	@node --import tsx src/main.ts help

setup:
	@sh scripts/check-prerequisites.sh
	@sh scripts/install-dependencies.sh setup

# npm writes this marker only after installing the locked dependency tree.
# Keep installation output off stdout so harness JSON/text stays machine-readable.
.PHONY: dependencies
dependencies:
	@sh scripts/install-dependencies.sh auto

node_modules/.package-lock.json: dependencies

board help build typecheck lint test duplicates deadcode health check briefing capacity ci-status ci-dispatch verify pr-status pr-status-update task-status task-update task-decision pr-check task-deliver command-help task-assign task-reconcile task-start task-result review decide task-release task-ready task-cleanup deliver deliver-queue task-new task-edit finding: node_modules/.package-lock.json

build typecheck lint duplicates deadcode health:
	npm run $@

TEST_ARGS ?=
test:
	npm run test -- $(TEST_ARGS)

check:
	npm run check

briefing:
	@test "$(make_role_origin)" != file && test -n "$$ROLE" || { echo 'briefing requires explicit ROLE=id' >&2; exit 1; }
	@test -n "$$PROJECT" || { echo 'briefing requires PROJECT=id' >&2; exit 1; }
	@node --import tsx src/main.ts --format "$$FORMAT" --config "$$CONFIG" --role "$$ROLE" --project "$$PROJECT" briefing

capacity:
	@node --import tsx src/main.ts --format "$$FORMAT" --config "$$CONFIG" --role "$$ROLE" --session "$$SESSION" $(if $(PROJECT),--project "$$PROJECT") capacity

# Explicit candidate identity; optional run and PR merge-ref verification.
SHA ?=
RUN ?=
MODE ?= head
PR ?=
REF ?=
ci-status:
	@node --import tsx src/main.ts --format "$$FORMAT" --config "$$CONFIG" --project "$$PROJECT" ci-status $(if $(filter 1,$(WAIT)),--wait) --sha "$$SHA" --run "$$RUN" --mode "$$MODE" --pr "$$PR" $(if $(REF),--ref "$$REF")

ci-dispatch:
	@node --import tsx src/main.ts --format "$$FORMAT" --config "$$CONFIG" --project "$$PROJECT" ci-dispatch --sha "$$SHA" --pr "$$PR" --ref "$$REF"

# Named configured Make target only; no caller-supplied command or arguments.
verify:
	@test "$(make_role_origin)" != file && test "$(make_session_origin)" != file && test -n "$$ROLE" && test -n "$$SESSION" || { echo 'requires explicit trusted startup ROLE and SESSION' >&2; exit 1; }
	@node --import tsx src/main.ts --format "$$FORMAT" --config "$$CONFIG" --role "$$ROLE" --session "$$SESSION" --project "$$PROJECT" --revision "$$REVISION" --check "$$CHECK" --checkout "$$CHECKOUT" verify

FORMAT ?= text

.PHONY: pr-status pr-status-update
pr-status pr-status-update:
	@test "$@" != pr-status || test -n "$$PR" || { echo 'requires PR=number' >&2; exit 1; }
	@node --import tsx src/main.ts --format "$$FORMAT" --config "$$CONFIG" --project "$$PROJECT" --pr "$$PR" $(if $(ISSUE),--issue "$$ISSUE") $(if $(filter pr-status-update,$@),$(if $(filter-out file,$(make_role_origin)),--role "$$ROLE") $(if $(filter-out file,$(make_session_origin)),--session "$$SESSION")) $(if $(PROSE_FILE),--prose-file "$$PROSE_FILE" --expected-body-hash "$$EXPECT_BODY_HASH") $@

ISSUE ?=
ATTACHMENTS ?=
.PHONY: task-status
task-status:
	@test -n "$$ISSUE" || { echo 'requires ISSUE=number' >&2; exit 1; }
	@node --import tsx src/main.ts --format "$$FORMAT" --config "$$CONFIG" --project "$$PROJECT" --issue "$$ISSUE" $(if $(ATTACHMENTS),--attachments "$$ATTACHMENTS") task-status

INPUT ?=
.PHONY: task-update task-decision
task-update task-decision:
	@test "$(make_role_origin)" != file && test "$(make_session_origin)" != file && test -n "$$ROLE" && test -n "$$SESSION" || { echo 'requires explicit trusted startup ROLE and SESSION' >&2; exit 1; }
	@node --import tsx src/main.ts --format "$$FORMAT" --config "$$CONFIG" --role "$$ROLE" --session "$$SESSION" --project "$$PROJECT" --input-file "$$INPUT" github-call $(if $(filter task-decision,$@),github.decision,github.update)

PROSE_FILE ?=
EXPECT_BODY_HASH ?=
.PHONY: pr-check task-deliver
pr-check task-deliver:
	@node --import tsx src/main.ts --format "$$FORMAT" --config "$$CONFIG" --project "$$PROJECT" --pr "$$PR" $(if $(ISSUE),--issue "$$ISSUE") $(if $(SHA),--sha "$$SHA") $(if $(filter-out file,$(make_role_origin)),--role "$$ROLE") $(if $(filter-out file,$(make_session_origin)),--session "$$SESSION") $@

COMMAND ?=
.PHONY: command-help
command-help:
	@node --import tsx src/main.ts --format "$$FORMAT" --config "$$CONFIG" --role "$$ROLE" --project "$$PROJECT" command-help "$$COMMAND"

# Node's dependency-free type stripper works even when npm installation fails.
PHASE ?= gates
.PHONY: ci-check
ci-check:
	@node --experimental-strip-types src/ci-runner-main.ts "$$PHASE"

TARGET_ROLE ?=
TARGET_SESSION ?=
SUMMARY ?=
VERDICT ?=
NOTES ?=
.PHONY: task-assign task-reconcile task-start task-result review decide task-release task-ready task-cleanup deliver
task-assign task-reconcile task-start task-result review decide task-release task-ready task-cleanup deliver:
	@test "$(make_role_origin)" != file && test "$(make_session_origin)" != file && test -n "$$ROLE" && test -n "$$SESSION" || { echo 'requires explicit trusted startup ROLE and SESSION' >&2; exit 1; }
	@node --import tsx src/main.ts --config "$$CONFIG" --role "$$ROLE" --session "$$SESSION" --project "$$PROJECT" --issue "$$ISSUE" --format "$$FORMAT" $(if $(filter task-assign task-release,$@),--target-role "$$TARGET_ROLE") $(if $(filter task-assign,$@),--target-session "$$TARGET_SESSION") $(if $(filter task-result review decide deliver,$@),--pr "$$PR") $(if $(and $(filter task-start task-result review decide task-cleanup,$@),$(CHECKOUT)),--checkout "$$CHECKOUT") $(if $(filter task-result,$@),--make-env) $(if $(filter review decide,$@),--verdict "$$VERDICT" --notes "$$NOTES") $@

TITLE ?=
PARENT ?=
DEPENDS ?=
BLOCKS ?=
STATE ?= auto
DRY_RUN ?=
.PHONY: task-new
task-new:
	@test "$(make_role_origin)" != file && test "$(make_session_origin)" != file && test -n "$$ROLE" && test -n "$$SESSION" || { echo 'requires explicit trusted startup ROLE and SESSION' >&2; exit 1; }
	@node --import tsx src/main.ts --config "$$CONFIG" --project "$$PROJECT" --role "$$ROLE" --session "$$SESSION" task-new $(if $(ISSUE_TYPE),--type "$$ISSUE_TYPE") $(if $(PRIORITY),--priority "$$PRIORITY") --state "$$STATE" --format "$$FORMAT" --make-env --input-file "$$INPUT" $(if $(PARENT),--parent "$$PARENT") $(if $(DEPENDS),--depends "$$DEPENDS") $(if $(BLOCKS),--blocks "$$BLOCKS") $(if $(FOUND_IN),--found-in "$$FOUND_IN") $(if $(DRY_RUN),--dry-run)

.PHONY: board
board:
	@node --import tsx src/main.ts --format "$$FORMAT" --config "$$CONFIG" --project "$$PROJECT" board

.PHONY: task-edit
task-edit:
	@test "$(make_role_origin)" != file && test "$(make_session_origin)" != file && test -n "$$ROLE" && test -n "$$SESSION" || { echo 'requires explicit trusted startup ROLE and SESSION' >&2; exit 1; }
	@node --import tsx src/main.ts --config "$$CONFIG" --project "$$PROJECT" --role "$$ROLE" --session "$$SESSION" task-edit --state "$$STATE" --format "$$FORMAT" --issue "$$ISSUE" --input-file "$$INPUT" $(if $(DRY_RUN),--dry-run) $(if $(PRIORITY),--priority "$$PRIORITY") $(if $(ISSUE_TYPE),--type "$$ISSUE_TYPE") $(if $(PARENT),--parent "$$PARENT") $(if $(DEPENDS),--depends "$$DEPENDS") $(if $(BLOCKS),--blocks "$$BLOCKS")

.PHONY: handover
handover: node_modules/.package-lock.json
	@test "$(make_role_origin)" != file && test "$(make_session_origin)" != file && test -n "$$ROLE" && test -n "$$SESSION" || { echo 'requires explicit trusted startup ROLE and SESSION' >&2; exit 1; }
	@node --import tsx src/main.ts --config "$$CONFIG" --project "$$PROJECT" --role "$$ROLE" --session "$$SESSION" --format "$$FORMAT" handover
# Explicit runtime releases; never update automatically during delivery.
HARNESS_RUNTIME ?= $(HOME)/.local/share/project-24-7/runtime
.PHONY: harness-install harness-update harness-rollback
harness-install harness-update harness-rollback: node_modules/.package-lock.json
	@HARNESS_RUNTIME="$$HARNESS_RUNTIME" node --import tsx src/harness-runtime-main.ts "$@" "$$CONFIG" "$${REF:-origin/main}"

.PHONY: deliver-queue
deliver-queue:
	@test -n "$$PROJECT" -a -n "$$ROLE" -a -n "$$SESSION"
	@node --import tsx src/main.ts --config "$$CONFIG" --project "$$PROJECT" --role "$$ROLE" --session "$$SESSION" $(if $(MAX),--max "$$MAX") --format "$$FORMAT" deliver-queue

PLAN ?=
DIGEST ?=
.PHONY: metadata-migrate
metadata-migrate: node_modules/.package-lock.json
	@test "$(make_role_origin)" != file && test "$(make_session_origin)" != file && test -n "$$ROLE" && test -n "$$SESSION" || { echo 'requires explicit trusted startup ROLE and SESSION' >&2; exit 1; }
	@node --import tsx src/main.ts --config "$$CONFIG" --project "$$PROJECT" --role "$$ROLE" --session "$$SESSION" --format "$$FORMAT" metadata-migrate --plan "$$PLAN" $(if $(DIGEST),--digest "$$DIGEST") $(if $(filter 1,$(APPLY)),--apply) $(if $(filter 1,$(ROLLBACK)),--rollback)

# Preserve literal caller data, including Make dollar syntax, before export.
make_inputs := ATTACHMENTS CONFIG ROLE SESSION PROJECT FORMAT SHA RUN MODE PR REF WAIT REVISION CHECK CHECKOUT ISSUE INPUT PROSE_FILE EXPECT_BODY_HASH COMMAND PHASE TARGET_ROLE TARGET_SESSION SUMMARY VERDICT NOTES TITLE ROW STATUS PROBLEM CLASS FIXED_BY FOUND_IN STATE PRIORITY PARENT DEPENDS BLOCKS DRY_RUN HARNESS_RUNTIME MAX ISSUE_TYPE PLAN DIGEST APPLY ROLLBACK
make_role_origin := $(origin ROLE)
make_session_origin := $(origin SESSION)
$(foreach name,$(make_inputs),$(if $(filter file default undefined,$(origin $(name))),,$(eval override $(name) := $$(value $(name)))))
# Keep defaults out of unrelated build/test processes and their nested Make calls.
make_factory_targets := github-inventory briefing capacity ci-status ci-dispatch verify pr-status pr-status-update task-status task-update task-decision pr-check task-deliver command-help task-assign task-reconcile task-start task-result review decide task-release task-ready task-cleanup deliver task-new task-edit handover deliver-queue board finding
$(foreach name,$(filter-out HARNESS_RUNTIME,$(make_inputs)),$(eval $(make_factory_targets): export $(name) := $$(value $(name))))
harness-install harness-update harness-rollback: export HARNESS_RUNTIME := $(HARNESS_RUNTIME)

# These entry points do not select a factory identity for their child processes.
ci-check: export PHASE := $(PHASE)
$(foreach name,CONFIG REF,$(eval harness-install harness-update harness-rollback: export $(name) := $$(value $(name))))

.PHONY: finding
finding:
	@test "$(make_role_origin)" != file && test "$(make_session_origin)" != file && test -n "$$ROLE" && test -n "$$SESSION" || { echo 'requires explicit trusted startup ROLE and SESSION' >&2; exit 1; }
	@node --import tsx src/main.ts --config "$$CONFIG" --project "$$PROJECT" --role "$$ROLE" --session "$$SESSION" finding --format "$$FORMAT" --class "$$CLASS" --title "$$TITLE" --input-file "$$INPUT" $(if $(FIXED_BY),--fixed-by "$$FIXED_BY") $(if $(ROW),--row "$$ROW") $(if $(STATUS),--status "$$STATUS") $(if $(PROBLEM),--problem "$$PROBLEM")

.PHONY: github-inventory
github-inventory: node_modules/.package-lock.json
	@node --import tsx src/main.ts --format "$$FORMAT" github-inventory
# Generate references explicitly; semantic reconciliation belongs to #300.
.PHONY: references
references: node_modules/.package-lock.json
	npm run references
