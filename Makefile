.PHONY: help setup build typecheck lint test duplicates deadcode check briefing capacity ci-status verify

CONFIG ?= examples/factory.yaml
ROLE ?= coordinator
SESSION ?= operator
PROJECT ?=

help:
	@node --import tsx src/main.ts help

setup:
	npm ci

build typecheck lint duplicates deadcode:
	npm run $@

TEST_ARGS ?=
test:
	npm run test -- $(TEST_ARGS)

check:
	npm run check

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
	@node --import tsx src/main.ts --format "$(FORMAT)" --config "$(CONFIG)" --project "$(PROJECT)" ci-status --sha "$(SHA)" --run "$(RUN)" --mode "$(MODE)" --pr "$(PR)" $(if $(REF),--ref "$(REF)")

# Named configured Make target only; no caller-supplied command or arguments.
verify:
	@test "$(origin ROLE)" != file && test "$(origin SESSION)" != file && test -n "$(ROLE)" && test -n "$(SESSION)" || { echo 'requires explicit trusted startup ROLE and SESSION' >&2; exit 1; }
	@node --import tsx src/main.ts --format "$(FORMAT)" --config "$(CONFIG)" --role "$(ROLE)" --session "$(SESSION)" --project "$(PROJECT)" --revision "$(REVISION)" --check "$(CHECK)" --checkout "$(CHECKOUT)" verify

FORMAT ?= text

.PHONY: pr-status pr-status-update
pr-status pr-status-update:
	@test -n "$(PR)" || { echo 'requires PR=number' >&2; exit 1; }
	@node --import tsx src/main.ts --format "$(FORMAT)" --config "$(CONFIG)" --project "$(PROJECT)" --pr "$(PR)" $(if $(ISSUE),--issue "$(ISSUE)") $(if $(PROSE_FILE),--prose-file "$(PROSE_FILE)" --expected-body-hash "$(EXPECT_BODY_HASH)") $@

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
	@test -n "$(PR)" || { echo 'requires PR=number' >&2; exit 1; }
	@node --import tsx src/main.ts --format "$(FORMAT)" --config "$(CONFIG)" --project "$(PROJECT)" --pr "$(PR)" $(if $(ISSUE),--issue "$(ISSUE)") $(if $(SHA),--sha "$(SHA)") $@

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
.PHONY: task-assign task-start task-result review task-release deliver
task-assign task-start task-result review task-release deliver:
	@test "$(origin ROLE)" != file && test "$(origin SESSION)" != file && test -n "$(ROLE)" && test -n "$(SESSION)" || { echo 'requires explicit trusted startup ROLE and SESSION' >&2; exit 1; }
	@node --import tsx src/main.ts --config "$(CONFIG)" --role "$(ROLE)" --session "$(SESSION)" --project "$(PROJECT)" --issue "$(ISSUE)" --format "$(FORMAT)" $(if $(filter task-assign task-release,$@),--target-role "$(TARGET_ROLE)") $(if $(filter task-assign,$@),--target-session "$(TARGET_SESSION)") $(if $(filter task-result review deliver,$@),--pr "$(PR)") $(if $(filter task-result,$@),--summary "$(SUMMARY)") $(if $(filter review,$@),--verdict "$(VERDICT)" --notes "$(NOTES)") $@
