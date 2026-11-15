// Package native owns native GitHub metadata and reviewed request inventories.
package native

type inventoryRow struct {
	Verb                 string `json:"verb"`
	Fixture              string `json:"fixture"`
	Scenario             string `json:"scenario"`
	REST                 int    `json:"REST"`
	GraphQL              int    `json:"GraphQL"`
	CoreCost             int    `json:"coreCost"`
	CoreUnknown          bool   `json:"coreUnknown"`
	GraphqlCost          int    `json:"graphqlCost"`
	GraphqlUnknown       bool   `json:"graphqlUnknown"`
	EstimatedGraphqlCost int    `json:"estimatedGraphqlCost"`
	SecondaryCost        int    `json:"secondaryCost"`
	Writes               int    `json:"writes"`
	SequentialRounds     int    `json:"sequentialRounds,omitempty"`
}

// inventoryRows preserves the reviewed TypeScript fixture catalog and its order.
func inventoryRows() []inventoryRow {
	return []inventoryRow{
		{"briefing", "tests/cli/cli.github-inventory-reads.test.ts", "coordinator briefing", 0, 2, 0, false, 12, false, 12, 2, 0, 0},
		{"briefing", "tests/cli/cli.github-inventory-reads.test.ts", "implementer briefing", 0, 0, 0, false, 0, false, 0, 0, 0, 0},
		{"command-help", "tests/cli/cli.github-inventory-local.test.ts", "local command help", 0, 0, 0, false, 0, false, 0, 0, 0, 0},
		{"task-status", "tests/github/github-process.github-inventory-operations.test.ts", "assigned task status", 2, 1, 2, false, 1, false, 1, 3, 0, 0},
		{"pr-status", "tests/config/config-file.github-inventory-pr.test.ts", "exact-head PR status", 10, 0, 10, false, 0, false, 0, 10, 0, 0},
		{"ci-status", "tests/cli/cli.github-inventory-ci.test.ts", "pinned exact-head CI", 8, 0, 8, false, 0, false, 0, 8, 0, 0},
		{"ci-dispatch", "tests/cli/cli.github-inventory-ci.test.ts", "dispatch missing CI", 5, 0, 4, true, 0, false, 0, 9, 1, 0},
		{"ci-check", "tests/ci/ci-runner.test.ts", "preinstall dispatch identity", 1, 0, 1, false, 0, false, 0, 1, 0, 0},
		{"pr-check", "tests/config/config-file.github-inventory-pr.test.ts", "pr-check ready candidate", 18, 0, 18, false, 0, false, 0, 18, 0, 0},
		{"task-update", "tests/cli/cli.github-inventory-raw.test.ts", "raw task checkpoint", 9, 0, 9, false, 0, false, 0, 17, 2, 0},
		{"task-decision", "tests/cli/cli.github-inventory-raw.test.ts", "raw scoped decision", 31, 0, 31, false, 0, false, 0, 47, 4, 0},
		{"verify", "tests/quality/verification.test.ts", "local exact-revision verification", 0, 0, 0, false, 0, false, 0, 0, 0, 0},
		{"capacity", "tests/github/github-process.capacity-cli.test.ts", "capacity both quota buckets", 3, 0, 0, false, 0, false, 0, 3, 0, 0},
		{"pr-status-update", "tests/config/config-file.github-inventory-pr.test.ts", "publish PR readiness", 16, 0, 16, false, 0, false, 0, 20, 1, 0},
		{"task-deliver", "tests/config/config-file.github-inventory-pr.test.ts", "task-deliver ready candidate", 18, 0, 18, false, 0, false, 0, 18, 0, 0},
		{"task-assign", "tests/github/github-process.github-inventory-operations.test.ts", "assign reviewer", 13, 2, 10, false, 2, false, 2, 23, 2, 0},
		{"task-reconcile", "tests/github/github-process.github-inventory-operations.test.ts", "reconcile changed requirements", 10, 0, 10, false, 0, false, 0, 18, 2, 0},
		{"task-triage", "tests/github/github-process.github-inventory-operations.test.ts", "triage sinking task", 8, 0, 8, false, 0, false, 0, 16, 2, 0},
		{"task-start", "tests/github/github-process.github-inventory-operations.test.ts", "start assigned task", 9, 0, 9, false, 0, false, 0, 17, 2, 0},
		{"task-impl", "tests/github/github-graphql.task-verb-observations.test.ts", "publish result", 31, 0, 31, false, 0, false, 0, 47, 4, 0},
		{"review", "tests/github/github-graphql.task-verb-observations.test.ts", "publish review", 37, 0, 37, false, 0, false, 0, 73, 9, 0},
		{"decide", "tests/github/github-graphql.task-verb-observations.test.ts", "publish acceptance", 37, 0, 37, false, 0, false, 0, 73, 9, 0},
		{"task-release", "tests/github/github-process.github-inventory-operations.test.ts", "release implementer", 9, 0, 9, false, 0, false, 0, 17, 2, 0},
		{"deliver", "tests/github/github-graphql.task-verb-observations.test.ts", "deliver with 0 peer PRs", 16, 6, 16, false, 4, true, 4, 38, 4, 0},
		{"deliver", "tests/github/github-graphql.task-verb-observations.test.ts", "deliver with 1 peer PRs", 16, 7, 16, false, 4, true, 5, 43, 5, 0},
		{"deliver", "tests/github/github-graphql.task-verb-observations.test.ts", "deliver with 3 peer PRs", 16, 7, 16, false, 4, true, 5, 43, 5, 0},
		{"task-new", "tests/quality/quick-check.github-inventory-creation.test.ts", "create ready task", 6, 15, 5, true, 13, true, 15, 37, 4, 0},
		{"task-ready", "tests/github/github-process.github-inventory-operations.test.ts", "ready unassigned task", 7, 1, 7, false, 1, false, 1, 16, 2, 0},
		{"task-cleanup", "tests/task/task-cleanup.test.ts", "cleanup delivered checkout", 2, 0, 2, false, 0, false, 0, 2, 0, 0},
		{"task-edit", "tests/task/task-edit.test.ts", "edit assigned requirements", 12, 6, 12, false, 6, false, 6, 30, 3, 0},
		{"handover", "tests/github/github-process.github-inventory-operations.test.ts", "one assigned task handover", 0, 0, 0, false, 0, false, 0, 0, 0, 0},
		{"handover", "tests/github/github-process.github-inventory-operations.test.ts", "explicit task inventory handover", 2, 1, 2, false, 1, false, 1, 3, 0, 0},
		{"deliver-queue", "tests/ci/ci.github-inventory-queue.test.ts", "queue one ready candidate", 33, 9, 33, false, 7, true, 7, 66, 6, 0},
		{"board", "tests/cli/cli.github-inventory-reads.test.ts", "empty board", 0, 2, 0, false, 12, false, 12, 2, 0, 0},
		{"board", "tests/cli/cli.github-inventory-reads.test.ts", "board one CI candidate", 1, 3, 1, false, 13, false, 13, 4, 0, 0},
		{"finding", "tests/findings/finding.test.ts", "create finding with reference", 4, 0, 4, false, 0, false, 0, 8, 1, 0},
		{"github-call", "tests/cli/cli.github-inventory-raw.test.ts", "generic task checkpoint", 9, 0, 9, false, 0, false, 0, 17, 2, 0},
		{"help", "tests/cli/cli.github-inventory-local.test.ts", "local help", 0, 0, 0, false, 0, false, 0, 0, 0, 0},
		{"github-inventory", "tests/cli/cli.github-inventory-local.test.ts", "local inventory", 0, 0, 0, false, 0, false, 0, 0, 0, 0},
		{"setup", "tests/cli/cli.github-inventory-local.test.ts", "setup auth observation", 1, 0, 0, true, 0, false, 0, 1, 0, 0},
		{"harness-install", "tests/runtime/harness-runtime.test.ts", "runtime install wrapper delegates smoke CLI", 0, 0, 0, false, 0, false, 0, 0, 0, 0},
		{"harness-update", "tests/runtime/harness-runtime.test.ts", "runtime update wrapper delegates smoke CLI", 0, 0, 0, false, 0, false, 0, 0, 0, 0},
		{"harness-rollback", "tests/runtime/harness-runtime.test.ts", "runtime rollback wrapper restores previous release", 0, 0, 0, false, 0, false, 0, 0, 0, 0},
		{"adr", "tests/cli/cli.adr-commands.test.ts", "local architecture decision catalog validation", 0, 0, 0, false, 0, false, 0, 0, 0, 0},
		{"owner-report", "tests/github/github-inventory.j.html-output.test.ts", "saved owner report without observations", 0, 0, 0, false, 0, false, 0, 0, 0, 0},
		{"deliver", "tests/github/github-delivery-snapshot.test.ts", "delivery readiness snapshot with native CI", 1, 1, 1, false, 1, false, 1, 2, 0, 0},
		{"deliver", "tests/github/github-delivery-merge-ci.test.ts", "delivery merge-result readiness snapshot", 3, 1, 3, false, 1, false, 12, 4, 0, 2},
		{"config", "tests/cli/cli.github-inventory-config.test.ts", "operational config show", 1, 0, 0, true, 0, false, 0, 1, 0, 0},
		{"config", "tests/cli/cli.github-inventory-config.test.ts", "operational config set", 2, 0, 1, true, 0, false, 0, 6, 1, 0},
		{"capacity-reset", "tests/capacity/capacity-reset.test.ts", "explicit quota reset without GitHub calls", 0, 0, 0, false, 0, false, 0, 0, 0, 0},
		{"conflict-hotspots", "tests/quality/conflict-hotspots.cli.test.ts", "local conflict hotspots", 0, 0, 0, false, 0, false, 0, 0, 0, 0},
		{"sense", "tests/cli/cli.github-inventory-reads.test.ts", "sense board summary", 0, 2, 0, false, 12, false, 12, 2, 0, 0},
		{"schedule", "tests/schedules/schedule-cli.test.ts", "schedule command digest", 0, 0, 0, false, 0, false, 0, 0, 0, 0},
	}
}
