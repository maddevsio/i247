package native

import (
	"context"
	"encoding/json"
	"errors"
	"reflect"
	"strings"
	"testing"
)

type nativeStep struct {
	contains  string
	variables map[string]any
	mutation  bool
	response  json.RawMessage
	failure   error
}
type nativeScript struct {
	t     *testing.T
	steps []nativeStep
	index int
}

func (script *nativeScript) GraphQL(_ context.Context, query string, variables map[string]any, mutation bool) (json.RawMessage, error) {
	script.t.Helper()
	if script.index >= len(script.steps) {
		script.t.Fatalf("unexpected GraphQL: %s", query)
	}
	step := script.steps[script.index]
	script.index++
	if !strings.Contains(query, step.contains) || mutation != step.mutation {
		script.t.Fatalf("operation %d: %s mutation=%v", script.index, query, mutation)
	}
	if step.variables != nil && !reflect.DeepEqual(variables, step.variables) {
		script.t.Fatalf("variables: got %v want %v", variables, step.variables)
	}
	return step.response, step.failure
}

// scheduledPages supplies fixed callback inputs only; it makes no pagination decisions.
func scheduledPages[T any](cursors ...*string) Collector[T] {
	if len(cursors) == 0 {
		cursors = []*string{nil}
	}
	return func(ctx context.Context, observe func(context.Context, *string) (Connection[T], error)) ([]T, error) {
		var nodes []T
		for _, cursor := range cursors {
			page, err := observe(ctx, cursor)
			if err != nil {
				return nil, err
			}
			nodes = append(nodes, page.Nodes...)
		}
		return nodes, nil
	}
}

func scriptedClient(t *testing.T, steps ...nativeStep) Client {
	t.Helper()
	script := &nativeScript{t: t, steps: steps}
	t.Cleanup(func() {
		if script.index != len(script.steps) {
			t.Errorf("consumed %d of %d operations", script.index, len(script.steps))
		}
	})
	client := NewClient(script)
	client.References = scheduledPages[Reference]()
	client.Values = scheduledPages[FieldValue]()
	client.Priorities = scheduledPages[PriorityIssue]()
	client.Fields = scheduledPages[CatalogField]()
	client.Types = scheduledPages[CatalogType]()
	client.CanonicalRepository = func(repository string) (string, error) { return repository, nil }
	return client
}

func rawNative(t *testing.T, value any) json.RawMessage {
	t.Helper()
	data, err := json.Marshal(value)
	if err != nil {
		t.Fatal(err)
	}
	return data
}

func nativeResponse(t *testing.T, key string, value any) json.RawMessage {
	t.Helper()
	return rawNative(t, map[string]any{key: value, "rateLimit": map[string]any{"cost": 1, "remaining": 100, "resetAt": "2026-11-16T00:00:00Z"}})
}

func observedNativeIssue() Issue {
	issue := testNativeIssue()
	issue.IssueFieldValues.Nodes = []FieldValue{}
	issue.BlockedBy.Nodes = []Reference{}
	issue.Blocking.Nodes = []Reference{}
	issue.SubIssues.Nodes = []Reference{}
	return issue
}

func issueStep(t *testing.T, issue Issue) nativeStep {
	t.Helper()
	return nativeStep{contains: "issue(number:1)", response: nativeResponse(t, "repository", map[string]any{"issue": issue})}
}

func TestNativeClientObservationFailures(t *testing.T) {
	failure := errors.New("transport unavailable")
	client := scriptedClient(t, nativeStep{failure: failure})
	if _, err := client.ReadIssue(context.Background(), "maddevsio/i247", 1); !errors.Is(err, failure) {
		t.Fatalf("transport error: %v", err)
	}
	client = scriptedClient(t, nativeStep{response: json.RawMessage(`{`)})
	if _, err := client.ReadIssue(context.Background(), "maddevsio/i247", 1); err == nil {
		t.Fatal("invalid data decoded")
	}
	client = scriptedClient(t, nativeStep{response: json.RawMessage(`{}`)})
	if _, err := client.ReadIssue(context.Background(), "maddevsio/i247", 1); err == nil {
		t.Fatal("missing charged-cost observation accepted")
	}
	for _, raw := range []string{`{}`, `{"rateLimit":true}`, `{"rateLimit":{"cost":-1,"remaining":1,"resetAt":"2026-11-16T00:00:00Z"}}`, `{"rateLimit":{"cost":1,"remaining":1,"resetAt":"invalid"}}`} {
		if err := validateNativeCost(json.RawMessage(raw)); err == nil {
			t.Fatalf("unknown cost accepted: %s", raw)
		}
	}
}

func failCanonicalAt(call int, failure error) func(string) (string, error) {
	calls := 0
	return func(repository string) (string, error) {
		calls++
		if calls == call {
			return "", failure
		}
		return repository, nil
	}
}

func failedCollection[T any](failure error) Collector[T] {
	return func(context.Context, func(context.Context, *string) (Connection[T], error)) ([]T, error) {
		return nil, failure
	}
}

func assertInvalidShape(t *testing.T, validate func(jsonValue) bool, inputs ...string) {
	t.Helper()
	for _, input := range inputs {
		value, err := parseDomainJSON([]byte(input))
		if err != nil {
			t.Fatal(err)
		}
		if validate(value) {
			t.Fatalf("invalid observation accepted: %s", input)
		}
	}
}

func requireNativeRefusal(t *testing.T, err error, reason string) {
	t.Helper()
	if err == nil || !strings.Contains(err.Error(), reason) {
		t.Fatalf("expected refusal containing %q, got %v", reason, err)
	}
}
