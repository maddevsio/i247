package native

import (
	"context"
	"errors"
	"strings"
	"testing"
)

func TestReadNativeIssueAndPriority(t *testing.T) {
	issue := observedNativeIssue()
	client := scriptedClient(t, issueStep(t, issue))
	got, err := client.ReadIssue(context.Background(), "maddevsio/i247", 1)
	if err != nil || got.ID != "I1" || got.BlockedBy.Nodes == nil {
		t.Fatalf("read issue: %+v %v", got, err)
	}
	issue.State = "CLOSED"
	client = scriptedClient(t, issueStep(t, issue))
	priority, err := client.ReadPriorityIssue(context.Background(), "maddevsio/i247", 1)
	if err != nil || priority.State != "CLOSED" {
		t.Fatalf("closed priority projection: %+v %v", priority, err)
	}
}

func TestCompleteNativeIssueUsesContinuationQueries(t *testing.T) {
	issue := observedNativeIssue()
	issue.BlockedBy = Connection[Reference]{Nodes: []Reference{}, PageInfo: PageInfo{HasNextPage: true, EndCursor: stringValue("relations")}}
	issue.IssueFieldValues.PageInfo = PageInfo{HasNextPage: true, EndCursor: stringValue("fields")}
	prerequisite := Reference{ID: "B", Number: 2, URL: "https://github.com/maddevsio/i247/issues/2", State: "CLOSED"}
	value := FieldValue{Typename: "IssueFieldSingleSelectValue", Field: &Named{ID: "F", Name: "Priority"}, OptionID: stringValue("O"), Value: stringValue("High")}
	client := scriptedClient(t,
		nativeStep{contains: "blockedBy(first:5,after:$cursor)", variables: map[string]any{"id": "I1", "cursor": "relations"}, response: nativeResponse(t, "node", map[string]any{"blockedBy": Connection[Reference]{Nodes: []Reference{prerequisite}}})},
		nativeStep{contains: "issueFieldValues(first:5,after:$cursor)", variables: map[string]any{"id": "I1", "cursor": "fields"}, response: nativeResponse(t, "node", map[string]any{"issueFieldValues": Connection[FieldValue]{Nodes: []FieldValue{value}}})},
	)
	invocation := 0
	client.References = func(ctx context.Context, observer func(context.Context, *string) (Connection[Reference], error)) ([]Reference, error) {
		invocation++
		if invocation == 1 {
			return scheduledPages[Reference](nil, stringValue("relations"))(ctx, observer)
		}
		return scheduledPages[Reference]()(ctx, observer)
	}
	client.Values = scheduledPages[FieldValue](nil, stringValue("fields"))
	got, err := client.CompleteIssue(context.Background(), issue)
	if err != nil || len(got.BlockedBy.Nodes) != 1 || got.BlockedBy.PageInfo.HasNextPage || len(got.IssueFieldValues.Nodes) != 1 {
		t.Fatalf("completion: %+v %v", got, err)
	}
}

func TestNativeReadRefusals(t *testing.T) {
	client := scriptedClient(t)
	for _, number := range []int{0, 9007199254740992} {
		if _, err := client.ReadIssue(context.Background(), "maddevsio/i247", number); err == nil {
			t.Fatal("invalid number accepted")
		}
	}
	if _, err := client.ReadIssue(context.Background(), "invalid", 1); err == nil {
		t.Fatal("invalid repository accepted")
	}
	issue := observedNativeIssue()
	issue.Number = 2
	client = scriptedClient(t, issueStep(t, issue))
	if _, err := client.ReadIssue(context.Background(), "maddevsio/i247", 1); err == nil {
		t.Fatal("wrong issue admitted")
	}
	client = scriptedClient(t, nativeStep{response: nativeResponse(t, "repository", map[string]any{"issue": nil})})
	if _, err := client.ReadIssue(context.Background(), "maddevsio/i247", 1); err == nil {
		t.Fatal("unavailable issue admitted")
	}
	failure := errors.New("pagination unavailable")
	issue = observedNativeIssue()
	client = scriptedClient(t, issueStep(t, issue))
	client.References = func(context.Context, func(context.Context, *string) (Connection[Reference], error)) ([]Reference, error) {
		return nil, failure
	}
	if _, err := client.ReadIssue(context.Background(), "maddevsio/i247", 1); !errors.Is(err, failure) {
		t.Fatalf("collection failure: %v", err)
	}
	issue.BlockedBy.Nodes = []Reference{{ID: "same"}, {ID: "same"}}
	client = scriptedClient(t)
	if _, err := client.CompleteIssue(context.Background(), issue); err == nil {
		t.Fatal("duplicated relations admitted")
	}
	client.Values = func(context.Context, func(context.Context, *string) (Connection[FieldValue], error)) ([]FieldValue, error) {
		return nil, failure
	}
	if _, err := client.CompleteIssue(context.Background(), observedNativeIssue()); !errors.Is(err, failure) {
		t.Fatalf("field failure: %v", err)
	}
}

func TestNativeContinuationFailures(t *testing.T) {
	failure := errors.New("page failed")
	client := scriptedClient(t, nativeStep{failure: failure})
	issue := observedNativeIssue()
	client.References = scheduledPages[Reference](stringValue("next"))
	if _, err := client.CompleteIssue(context.Background(), issue); !errors.Is(err, failure) {
		t.Fatalf("continuation failed: %v", err)
	}
	client = scriptedClient(t, nativeStep{response: nativeResponse(t, "node", map[string]any{"blockedBy": nil})})
	client.References = scheduledPages[Reference](stringValue("next"))
	if _, err := client.CompleteIssue(context.Background(), issue); err == nil {
		t.Fatal("unavailable continuation accepted")
	}
}

func TestReadNativePriorityInventory(t *testing.T) {
	first := observedNativeIssue().PriorityIssue
	second := first
	second.ID = "I2"
	second.Number = 2
	second.URL = "https://github.com/maddevsio/i247/issues/2"
	client := scriptedClient(t,
		nativeStep{contains: "issues(first:10,states:OPEN)", variables: map[string]any{"owner": "maddevsio", "name": "i247"}, response: nativeResponse(t, "repository", map[string]any{"issues": Connection[PriorityIssue]{Nodes: []PriorityIssue{first}}})},
		nativeStep{contains: "issues(first:10,states:OPEN,after:$cursor)", variables: map[string]any{"owner": "maddevsio", "name": "i247", "cursor": "next"}, response: nativeResponse(t, "repository", map[string]any{"issues": Connection[PriorityIssue]{Nodes: []PriorityIssue{second}}})},
	)
	client.Priorities = scheduledPages[PriorityIssue](nil, stringValue("next"))
	got, err := client.ReadPriorities(context.Background(), "maddevsio/i247")
	if err != nil || len(got) != 2 {
		t.Fatalf("priority inventory: %+v %v", got, err)
	}
}

func TestNativePriorityReadFailures(t *testing.T) {
	client := scriptedClient(t)
	if _, err := client.ReadPriorities(context.Background(), "invalid"); err == nil {
		t.Fatal("invalid inventory repository")
	}
	failure := errors.New("inventory unavailable")
	client = scriptedClient(t, nativeStep{failure: failure})
	if _, err := client.ReadPriorities(context.Background(), "maddevsio/i247"); !errors.Is(err, failure) {
		t.Fatal(err)
	}
	for _, modify := range []func(*PriorityIssue){func(issue *PriorityIssue) { issue.State = "CLOSED" }, func(issue *PriorityIssue) { issue.URL = "https://github.com/foreign/repo/issues/1" }} {
		issue := observedNativeIssue().PriorityIssue
		modify(&issue)
		client = scriptedClient(t, nativeStep{response: nativeResponse(t, "repository", map[string]any{"issues": Connection[PriorityIssue]{Nodes: []PriorityIssue{issue}}})})
		if _, err := client.ReadPriorities(context.Background(), "maddevsio/i247"); err == nil {
			t.Fatal("invalid inventory admitted")
		}
	}
	issue := observedNativeIssue().PriorityIssue
	client = scriptedClient(t, nativeStep{response: nativeResponse(t, "repository", map[string]any{"issues": Connection[PriorityIssue]{Nodes: []PriorityIssue{issue, issue}}})})
	if _, err := client.ReadPriorities(context.Background(), "maddevsio/i247"); err == nil || !strings.Contains(err.Error(), "duplicated") {
		t.Fatalf("duplicated priority: %v", err)
	}
	client = scriptedClient(t, nativeStep{failure: failure})
	if _, err := client.ReadPriorityIssue(context.Background(), "maddevsio/i247", 1); !errors.Is(err, failure) {
		t.Fatal(err)
	}
	client = scriptedClient(t, nativeStep{response: nativeResponse(t, "repository", map[string]any{"issue": nil})})
	if _, err := client.ReadPriorityIssue(context.Background(), "maddevsio/i247", 1); err == nil {
		t.Fatal("unavailable priority issue accepted")
	}
	client = scriptedClient(t, issueStep(t, observedNativeIssue()))
	client.Values = func(context.Context, func(context.Context, *string) (Connection[FieldValue], error)) ([]FieldValue, error) {
		return nil, failure
	}
	if _, err := client.ReadPriorityIssue(context.Background(), "maddevsio/i247", 1); !errors.Is(err, failure) {
		t.Fatal(err)
	}
}

func TestNativeContinuationMissingProjection(t *testing.T) {
	client := scriptedClient(t, nativeStep{response: nativeResponse(t, "node", map[string]any{})})
	client.References = scheduledPages[Reference](stringValue("next"))
	if _, err := client.CompleteIssue(context.Background(), observedNativeIssue()); err == nil {
		t.Fatal("missing continuation projection accepted")
	}
}
