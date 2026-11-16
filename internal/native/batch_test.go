package native

import (
	"context"
	"errors"
	"strings"
	"testing"
)

func nativeBatchPlan(operations ...Operation) Plan {
	return Plan{Version: 1, Repository: "maddevsio/i247", Revision: strings.Repeat("a", 40), Operations: operations, Targets: map[string]Target{"I1": {Repository: "maddevsio/i247", Number: 1}}}
}

func TestNativeBatchPublicationAndCompletedFinalState(t *testing.T) {
	client := scriptedClient(t, nativeTypeRead(t, "T1"), nativeTypeRead(t, "T1"), mutationAck(), nativeTypeRead(t, "T2"), nativeTypeRead(t, "T2"))
	if err := client.PublishBatch(context.Background(), nativeBatchPlan(typeOperation())); err != nil {
		t.Fatal(err)
	}
	issue := observedNativeIssue()
	issue.Parent = &Reference{ID: "new", Number: 2, URL: "https://github.com/maddevsio/i247/issues/2", State: "OPEN"}
	plan := nativeBatchPlan(Operation{Kind: "parent", Issue: "I1", From: stringValue("old")}, Operation{Kind: "parent", Issue: "I1", To: stringValue("new")})
	client = scriptedClient(t, issueStep(t, issue), issueStep(t, issue))
	if err := client.PublishBatch(context.Background(), plan); err != nil {
		t.Fatalf("final state did not supersede intermediate removal: %v", err)
	}
}

func TestNativeBatchDependencyKeys(t *testing.T) {
	operations := []Operation{{Kind: "dependency", Issue: "I1", From: stringValue("B")}, {Kind: "dependency", Issue: "I1", To: stringValue("B")}, {Kind: "priority", Issue: "I1", Field: "F", To: stringValue("O")}}
	final := finalOperations(operations)
	if len(final.keys) != 2 || final.operations[final.keys[0]].To == nil {
		t.Fatalf("final effects not selected: %+v", final)
	}
}

func TestNativeBatchErrorsAndVerification(t *testing.T) {
	failure := errors.New("batch observation unavailable")
	plan := nativeBatchPlan(typeOperation())
	for _, steps := range [][]nativeStep{
		{{failure: failure}},
		{nativeTypeRead(t, "T2"), {failure: failure}},
		{nativeTypeRead(t, "T2"), nativeTypeRead(t, "T1")},
		{nativeTypeRead(t, "T2"), nativeTypeRead(t, "T3")},
		{nativeTypeRead(t, "T1"), nativeTypeRead(t, "T1"), {mutation: true, failure: failure}},
	} {
		if err := scriptedClient(t, steps...).PublishBatch(context.Background(), plan); err == nil {
			t.Fatal("unproven batch accepted")
		}
	}
	wrong := observedNativeIssue()
	wrong.ID = "different"
	for _, steps := range [][]nativeStep{{issueStep(t, wrong)}, {nativeTypeRead(t, "T2"), issueStep(t, wrong)}} {
		if err := scriptedClient(t, steps...).PublishBatch(context.Background(), plan); err == nil {
			t.Fatal("issue identity drift accepted")
		}
	}
	invalid := plan
	invalid.Version = 0
	if err := scriptedClient(t).PublishBatch(context.Background(), invalid); err == nil {
		t.Fatal("invalid plan admitted")
	}
	missing := plan
	missing.Targets = map[string]Target{}
	if err := scriptedClient(t).PublishBatch(context.Background(), missing); err == nil {
		t.Fatal("unbound target admitted")
	}
	client := scriptedClient(t, nativeTypeRead(t, "T1"))
	calls := 0
	client.CanonicalRepository = func(value string) (string, error) {
		calls++
		if calls == 5 {
			return "", failure
		}
		return value, nil
	}
	if err := client.PublishBatch(context.Background(), plan); !errors.Is(err, failure) {
		t.Fatalf("pre-write scope recheck failure: %v", err)
	}
}

func TestNativeMutationTargetBinding(t *testing.T) {
	plan := nativeBatchPlan(typeOperation())
	for _, failedCall := range []int{1, 2} {
		client := scriptedClient(t)
		calls := 0
		failure := errors.New("repository unavailable")
		client.CanonicalRepository = func(value string) (string, error) {
			calls++
			if calls == failedCall {
				return "", failure
			}
			return value, nil
		}
		if _, err := client.mutationTarget(plan, typeOperation()); !errors.Is(err, failure) {
			t.Fatal(err)
		}
	}
	plan.Targets["I1"] = Target{Repository: "foreign/repo", Number: 1}
	if _, err := scriptedClient(t).mutationTarget(plan, typeOperation()); err == nil {
		t.Fatal("foreign plan target admitted")
	}
}
