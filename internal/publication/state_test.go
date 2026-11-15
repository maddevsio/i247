package publication

import (
	"errors"
	"strings"
	"testing"
	"time"

	"github.com/maddevsio/i247/internal/command"
)

var fixed = time.Date(2026, 11, 16, 0, 0, 0, 0, time.UTC)

func fixture() Record {
	return Record{"schemaVersion": float64(1), "version": float64(1), "issue": "https://github.com/o/r/issues/8", "requirements": Record{"hash": "hash"}, "assignment": Record{"id": "worker", "role": "implementer", "sessionId": "builder", "owner": "worker", "workCycle": float64(1), "active": true}, "requests": []any{Record{"id": "request", "tool": "github.update", "operation": `{"projectId":"sample","action":"progress"}`, "command": Record{"verb": "task-impl", "alias": "IMP", "role": "implementer", "sessionId": "builder", "startedAt": "2026-11-15T23:00:00Z", "finishedAt": nil, "exit": nil}, "publication": Record{"pr": float64(17), "sha": "head", "workCycle": float64(1), "status": "pending", "error": nil}}}}
}

func requireError(t *testing.T, err error, want string) {
	t.Helper()
	if err == nil || !strings.Contains(err.Error(), want) {
		t.Fatalf("got %v; want %s", err, want)
	}
}

func TestStateRecovery(t *testing.T) {
	state := fixture()
	receipt := mustReceipt(t, state)
	if Receipt(state, "missing") != nil {
		t.Fatal("invented receipt")
	}
	input, err := RetainedOperation(state, "request", "github.update", "i247")
	if err != nil || input["projectId"] != "i247" {
		t.Fatal(input, err)
	}
	input, err = RetainedOperation(state, "request", "github.update", "other")
	if err != nil || input["projectId"] != "sample" {
		t.Fatal(input, err)
	}
	_, err = RetainedOperation(state, "request", "github.decision", "i247")
	requireError(t, err, "Unknown/legacy")
	receipt["operation"] = "{"
	_, err = RetainedOperation(state, "request", "github.update", "i247")
	requireError(t, err, "unexpected")
	receipt["operation"] = `{"action":"retry"}`
	_, err = RetainedOperation(state, "request", "github.update", "i247")
	requireError(t, err, "recursive")
	state["requests"] = append(entries(state["requests"]), Record{"id": "legacy"})
	CompactCommands(state)
	stored := StoredCommand(state, receipt)
	if stored["sessionId"] != "builder" || stored["pr"] != float64(17) || stored["head"] != "head" {
		t.Fatal(stored)
	}
	if !strings.Contains(text(stored["recovery"]), "request") {
		t.Fatal(stored)
	}
	FinishCommand(receipt, fixed, 0)
	Touch(state, fixed)
	CompactCommands(state)
	if object(receipt["command"])["startedAt"] != "2026-11-15T23:00:00Z" || state["version"] != float64(2) {
		t.Fatal(state)
	}
	state["assignment"] = nil
	if StoredCommand(state, receipt)["sessionId"] != nil {
		t.Fatal("invented session")
	}
}

func TestCommandHistoryAndOwners(t *testing.T) {
	state := fixture()
	receipt := mustReceipt(t, state)
	command := object(receipt["command"])
	command["recovery"] = "original retry"
	command["pr"] = float64(19)
	command["head"] = "explicit"
	if StoredCommand(state, receipt)["recovery"] != "original retry" {
		t.Fatal("lost recovery")
	}
	state["assignmentHistory"] = []any{Record{"assignment": state["assignment"]}}
	state["assignment"] = nil
	CompactCommands(state)
	if StoredCommand(state, receipt)["sessionId"] != "builder" {
		t.Fatal("lost historical identity")
	}
	reviewer := Record{"id": "reviewer", "sessionId": "review-session"}
	state["decisionAssignments"] = []any{reviewer}
	state["decisions"] = []any{Record{"id": "decision", "assignmentId": "reviewer"}}
	if Owner(state, "comment-decision")["sessionId"] != "review-session" || Owner(state, "decision")["id"] != "reviewer" {
		t.Fatal("wrong owner")
	}
	if Owner(state, "other") != nil {
		t.Fatal("invented owner")
	}
	command["sessionId"] = "unassigned"
	receipt["publication"] = nil
	CompactCommands(state)
	if command["sessionId"] != "unassigned" {
		t.Fatal("lost unassigned command")
	}
}

func TestAdmission(t *testing.T) {
	state := fixture()
	owner := Actor{"implementer", "builder"}
	foreign := Actor{"reviewer", "other"}
	if err := RefuseUnfinishedCommand(state, owner, fixed); err != nil {
		t.Fatal(err)
	}
	requireError(t, RefuseUnfinishedCommand(state, foreign, fixed), "stale:")
	requireError(t, RefuseUnfinishedCommand(state, foreign, fixed.Add(-time.Hour)), "since 23:00")
	requireError(t, RefusePendingPublication(state, "other", &foreign, fixed), "wait for IMP")
	requireError(t, RefusePendingPublication(state, "other", &owner, fixed), "owner=implementer/worker")
	if err := RefusePendingPublication(state, "request", &foreign, fixed); err != nil {
		t.Fatal(err)
	}
	command := object(mustReceipt(t, state)["command"])
	command["startedAt"] = "invalid"
	requireError(t, RefuseUnfinishedCommand(state, foreign, fixed), "since invalid")
	command["finishedAt"] = "done"
	requireError(t, RefusePendingPublication(state, "other", nil, fixed), "Publication pending")
	publication := object(mustReceipt(t, state)["publication"])
	publication["status"] = "superseded"
	if err := RefuseUnfinishedCommand(state, foreign, fixed); err != nil {
		t.Fatal(err)
	}
	if err := RefusePendingPublication(state, "", &foreign, fixed); err != nil {
		t.Fatal(err)
	}
	state["requests"] = []any{Record{"id": "legacy"}}
	if err := RefuseUnfinishedCommand(state, foreign, fixed); err != nil {
		t.Fatal(err)
	}
}

func TestPendingAndSupersession(t *testing.T) {
	state := fixture()
	publication := object(mustReceipt(t, state)["publication"])
	if len(PendingPublications(state)) != 1 {
		t.Fatal("missing pending")
	}
	object(state["assignment"])["active"] = false
	if len(PendingPublications(state)) != 0 {
		t.Fatal("inactive pending")
	}
	object(state["assignment"])["active"] = true
	calls := 0
	observe := func(int) (*Pull, error) { calls++; return &Pull{SHA: "head", State: "open"}, nil }
	duplicate := clone(mustReceipt(t, state))
	duplicate["id"] = "second"
	state["requests"] = append(entries(state["requests"]), duplicate, Record{"id": "legacy"})
	if err := SupersedePublications(state, "hash", observe); err != nil || calls != 1 {
		t.Fatal(err, calls)
	}
	if err := SupersedePublications(state, "changed", observe); err != nil || calls != 1 || publication["status"] != "superseded" {
		t.Fatal(err, calls)
	}
	publication["status"] = "published"
	object(mustReceipt(t, state)["command"])["finishedAt"] = "done"
	if err := SupersedePublications(state, "hash", observe); err != nil {
		t.Fatal(err)
	}
	publication["status"] = "pending"
	for _, pull := range []*Pull{nil, {SHA: "head", State: "open"}, {SHA: "moved"}, {SHA: "head", State: "closed"}, {SHA: "head", Merged: true}} {
		publication["status"] = "pending"
		if err := SupersedePublications(state, "hash", func(int) (*Pull, error) { return pull, nil }); err != nil {
			t.Fatal(err)
		}
		if pull == nil && publication["status"] != "pending" {
			t.Fatal("unknown retired")
		}
	}
	publication["status"] = "pending"
	requireError(t, SupersedePublications(state, "hash", func(int) (*Pull, error) { return nil, errors.New("observe failed") }), "observe failed")
	publication["workCycle"] = float64(2)
	if err := SupersedePublications(state, "hash", observe); err != nil || publication["status"] != "superseded" {
		t.Fatal(err)
	}
}

func TestReceiptAndRegistration(t *testing.T) {
	receipt, err := CommandReceipt([]byte(`{"role":"implementer","sessionId":"builder"}`), []byte(`{"action":"start"}`), Record{"verb": "task-start"}, fixed)
	if err != nil || !strings.HasPrefix(text(receipt["id"]), "command-") || len(text(receipt["digest"])) != 64 {
		t.Fatal(receipt, err)
	}
	_, err = CommandReceipt([]byte("{"), []byte("{}"), nil, fixed)
	requireError(t, err, "unexpected")
	_, err = CommandReceipt([]byte("{}"), []byte("{"), nil, fixed)
	requireError(t, err, "unexpected")
	var registry command.Registry
	if err := RegisterCommands(&registry); err != nil || len(registry.Capabilities()) != 0 {
		t.Fatal(err)
	}
}

func mustReceipt(t *testing.T, state Record) Record {
	t.Helper()
	receipt := Receipt(state, "request")
	if receipt == nil {
		t.Fatal("missing fixture receipt")
	}
	return receipt
}
