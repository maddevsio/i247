package publication

import (
	"context"
	"errors"
	"fmt"
	"reflect"
	"testing"
	"time"

	"github.com/maddevsio/i247/internal/testkit"
)

func TestMain(m *testing.M) { testkit.VerifyMain(m) }

type memoryStore struct {
	state                  Record
	reads, saves           int
	readErrors, saveErrors map[int]error
}

func (m *memoryStore) Read(context.Context) (Record, error) {
	m.reads++
	if err := m.readErrors[m.reads]; err != nil {
		return nil, err
	}
	return clone(m.state), nil
}

func (m *memoryStore) Save(_ context.Context, before, state Record) (Record, error) {
	m.saves++
	if err := m.saveErrors[m.saves]; err != nil {
		return nil, err
	}
	if !reflect.DeepEqual(before, m.state) {
		return nil, errors.New("Issue changed before write")
	}
	m.state = clone(state)
	return clone(state), nil
}

type fixedClock struct{}

func (fixedClock) Now() time.Time { return fixed }
func (fixedClock) Wait(ctx context.Context, _ time.Duration) error {
	return fmt.Errorf("clock: %w", ctx.Err())
}

type projector struct {
	head                                   string
	headError                              error
	published, confirmed                   Projection
	publishError, confirmError, labelError error
	publishes, confirms, labels            int
}

func (p *projector) Publish(context.Context, int, string) (Projection, error) {
	p.publishes++
	return p.published, p.publishError
}

func (p *projector) Confirm(context.Context, int, Projection, Record) (Projection, error) {
	p.confirms++
	return p.confirmed, p.confirmError
}

func (p *projector) Label(context.Context, int, Projection) error { p.labels++; return p.labelError }

func setupFinisher() (Finisher, *memoryStore, *projector) {
	store := &memoryStore{state: fixture(), readErrors: map[int]error{}, saveErrors: map[int]error{}}
	project := &projector{published: Projection{Published: true, Head: "head", Changed: true}, confirmed: Projection{Published: true, Head: "head", Changed: true}}
	return Finisher{store, project, fixedClock{}, func(Record) string { return "hash" }}, store, project
}

func TestFinishExplicitRetry(t *testing.T) {
	finisher, store, project := setupFinisher()
	project.publishError = errors.New("HTTP 502 private-private")
	_, err := finisher.Finish(context.Background(), "request", true, true)
	requireError(t, err, "requestId=request")
	receipt := mustReceipt(t, store.state)
	if object(receipt["command"])["finishedAt"] != nil || object(receipt["publication"])["status"] != "pending" {
		t.Fatal(receipt)
	}
	if object(receipt["publication"])["error"] != "GitHub API error (HTTP 502)" {
		t.Fatal(receipt)
	}
	project.publishError = nil
	project.confirmed.Blockers = []Blocker{{Criterion: "Incoming required table was missing/stale; truthful table now published"}}
	result, err := finisher.Finish(context.Background(), "request", false, true)
	if err != nil || !result.Ready || result.Version != 5 || result.Next != "Delivery ready" {
		t.Fatal(result, err)
	}
	receipt = mustReceipt(t, store.state)
	command := object(receipt["command"])
	if command["startedAt"] != "2026-11-15T23:00:00Z" || command["finishedAt"] == nil || command["exit"] != float64(0) {
		t.Fatal(command)
	}
	project.published.Changed = false
	result, err = finisher.Finish(context.Background(), "request", false, false)
	if err != nil || result.Changed {
		t.Fatal(result, err, project)
	}
}

func TestFinishRecordedAndBlocked(t *testing.T) {
	finisher, store, project := setupFinisher()
	mustReceipt(t, store.state)["publication"] = nil
	result, err := finisher.Finish(context.Background(), "request", true, false)
	if err != nil || result.Status != "recorded" || store.saves != 0 {
		t.Fatal(result, err)
	}
	result, err = finisher.Finish(context.Background(), "request", true, true)
	if err != nil || result.Version != 2 || project.publishes != 0 {
		t.Fatal(result, err)
	}
	finisher, _, project = setupFinisher()
	project.confirmed.Blockers = []Blocker{{Criterion: "review", Next: "Review current head"}, {Criterion: "ci", Next: "Wait for CI"}}
	result, err = finisher.Finish(context.Background(), "request", false, false)
	if err != nil || result.Ready || result.Complete || result.Next != "Review current head; Wait for CI" {
		t.Fatal(result, err)
	}
}

func TestFinishFailures(t *testing.T) {
	cases := []struct {
		name, want string
		configure  func(*Finisher, *memoryStore, *projector)
	}{
		{"initial read", "test failure", func(_ *Finisher, s *memoryStore, _ *projector) { s.readErrors[1] = errTest }},
		{"unknown receipt", "Unknown retry", func(_ *Finisher, s *memoryStore, _ *projector) { s.state["requests"] = nil }},
		{"requirements moved", "requirements/cycle are stale", func(f *Finisher, _ *memoryStore, _ *projector) {
			f.RequirementsHash = func(Record) string { return "changed" }
		}},
		{"cycle moved", "requirements/cycle are stale", func(_ *Finisher, s *memoryStore, _ *projector) {
			object(s.state["assignment"])["workCycle"] = float64(2)
		}},
		{"error clear save", "publication failed", func(_ *Finisher, s *memoryStore, _ *projector) {
			object(mustReceipt(t, s.state)["publication"])["error"] = "previous"
			s.saveErrors[1] = errTest
		}},
		{"projection absent", "did not complete", func(_ *Finisher, _ *memoryStore, p *projector) { p.published.Published = false }},
		{"projection moved", "did not complete", func(_ *Finisher, _ *memoryStore, p *projector) { p.published.Head = "moved" }},
		{"confirmation save", "publication failed", func(_ *Finisher, s *memoryStore, _ *projector) { s.saveErrors[1] = errTest }},
		{"confirm", "publication failed", func(_ *Finisher, _ *memoryStore, p *projector) { p.confirmError = errTest }},
		{"label", "publication failed", func(_ *Finisher, _ *memoryStore, p *projector) { p.labelError = errTest }},
		{"completion read", "test failure", func(_ *Finisher, s *memoryStore, _ *projector) { s.readErrors[2] = errTest }},
		{"completion save", "test failure", func(_ *Finisher, s *memoryStore, _ *projector) { s.saveErrors[2] = errTest }},
		{"failure read", "publication failed", func(_ *Finisher, s *memoryStore, p *projector) { s.readErrors[2] = errTest; p.publishError = errTest }},
		{"failure save", "publication failed", func(_ *Finisher, s *memoryStore, p *projector) { s.saveErrors[1] = errTest; p.publishError = errTest }},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			finisher, store, project := setupFinisher()
			tc.configure(&finisher, store, project)
			_, err := finisher.Finish(context.Background(), "request", false, true)
			requireError(t, err, tc.want)
		})
	}
	finisher, store, _ := setupFinisher()
	mustReceipt(t, store.state)["publication"] = nil
	requireError(t, finisher.failure(context.Background(), "request", errTest), "canonical result preserved")
}

func TestSafeDiagnostics(t *testing.T) {
	cases := map[string]string{
		"HTTP: 403 diagnostic":            "GitHub API error (HTTP 403)",
		"private body":                    "Error: publication failed; no safe diagnostic fact available",
		"BODY readback mismatch; private": "Publication error: BODY readback mismatch",
		"Issue changed before write: head, private, issue body; reconcile and explicitly retry": "Publication error: Issue changed before write: head, issue body",
		"Issue changed before write: private; reconcile and explicitly retry":                   "Publication error: Issue changed before write",
	}
	for input, want := range cases {
		if got := Error(errors.New(input)); got != want {
			t.Fatalf("%q: %q != %q", input, got, want)
		}
	}
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	requireError(t, (fixedClock{}).Wait(ctx, time.Second), "canceled")
}

func (p *projector) CurrentHead(context.Context, int) (string, error) { return p.head, p.headError }

func TestCompletedReceiptsDoNotWriteAgain(t *testing.T) {
	for _, noCommand := range []bool{false, true} {
		finisher, store, _ := setupFinisher()
		receipt := mustReceipt(t, store.state)
		receipt["publication"] = nil
		if noCommand {
			receipt["command"] = nil
		} else {
			object(receipt["command"])["finishedAt"] = "done"
		}
		result, err := finisher.Finish(context.Background(), "request", false, true)
		if err != nil || result.Version != 1 || store.saves != 0 {
			t.Fatal(result, err)
		}
	}
}

func TestDecisionPublicationFailure(t *testing.T) {
	for _, tc := range []struct {
		head string
		err  error
		want string
	}{{"moved", nil, "head moved to moved"}, {"head", nil, "Retry the same command"}, {"", errTest, "Retry the same command"}} {
		finisher, store, project := setupFinisher()
		mustReceipt(t, store.state)["tool"] = "github.decision"
		project.head = tc.head
		project.headError = tc.err
		project.publishError = errTest
		_, err := finisher.Finish(context.Background(), "request", false, true)
		requireError(t, err, tc.want)
		expectedSaves := 1
		if tc.err != nil {
			expectedSaves = 0
		}
		if store.saves != expectedSaves {
			t.Fatalf("recovery writes=%d, want %d", store.saves, expectedSaves)
		}
	}
}
