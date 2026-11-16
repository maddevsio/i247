package native

import (
	"context"
	"encoding/json"
	"errors"
	"strings"
	"testing"

	"github.com/maddevsio/i247/internal/fault"
)

func typeOperation() Operation {
	return Operation{Kind: "type", Issue: "I1", From: stringValue("T1"), To: stringValue("T2")}
}

func mutationAck() nativeStep {
	return nativeStep{contains: "mutation{change:", mutation: true, response: json.RawMessage(`{"change":{"clientMutationId":null}}`)}
}

func nativeTypeRead(t *testing.T, id string) nativeStep {
	t.Helper()
	issue := observedNativeIssue()
	issue.IssueType = &Named{ID: id, Name: "Type"}
	return issueStep(t, issue)
}

func TestNativeMutationSelections(t *testing.T) {
	for _, test := range []struct {
		operation Operation
		want      string
	}{
		{typeOperation(), `updateIssue(input:{id:"I1",issueTypeId:"T2"})`},
		{Operation{Kind: "type", Issue: "I1"}, `updateIssue(input:{id:"I1",issueTypeId:null})`},
		{Operation{Kind: "priority", Issue: "I1", Field: "F", To: stringValue("O")}, `setIssueFieldValue(input:{issueId:"I1",issueFields:[{fieldId:"F",singleSelectOptionId:"O"}]})`},
		{Operation{Kind: "priority", Issue: "I1", Field: "F"}, `setIssueFieldValue(input:{issueId:"I1",issueFields:[{fieldId:"F",delete:true}]})`},
		{Operation{Kind: "parent", Issue: "I1", To: stringValue("P")}, `addSubIssue(input:{issueId:"P",subIssueId:"I1",replaceParent:false})`},
		{Operation{Kind: "parent", Issue: "I1", From: stringValue("P")}, `removeSubIssue(input:{issueId:"P",subIssueId:"I1"})`},
		{Operation{Kind: "dependency", Issue: "I1", To: stringValue("B")}, `addBlockedBy(input:{issueId:"I1",blockingIssueId:"B"})`},
		{Operation{Kind: "dependency", Issue: "I1", From: stringValue("B")}, `removeBlockedBy(input:{issueId:"I1",blockingIssueId:"B"})`},
	} {
		if got := mutationSelection(test.operation); got != test.want {
			t.Fatalf("mutation: %s want %s", got, test.want)
		}
	}
}

func TestApplyNativeOperationReadbackAndExplicitRetry(t *testing.T) {
	operation := typeOperation()
	client := scriptedClient(t, nativeTypeRead(t, "T1"), mutationAck(), nativeTypeRead(t, "T2"))
	changed, err := client.ApplyOperation(context.Background(), "maddevsio/i247", 1, operation)
	if err != nil || !changed {
		t.Fatalf("mutation: %v %v", changed, err)
	}
	// A retry after the state is observed complete must perform no write.
	client = scriptedClient(t, nativeTypeRead(t, "T2"))
	if changed, err := client.ApplyOperation(context.Background(), "maddevsio/i247", 1, operation); err != nil || changed {
		t.Fatalf("completed operation repeated: %v %v", changed, err)
	}
}

func TestApplyNativeOperationUncertainty(t *testing.T) {
	failure := errors.New("transport unavailable")
	unknown := fault.UnknownEffect{Cause: failure}
	client := scriptedClient(t, nativeTypeRead(t, "T1"), nativeStep{mutation: true, failure: unknown})
	if _, err := client.ApplyOperation(context.Background(), "maddevsio/i247", 1, typeOperation()); !errors.Is(err, failure) {
		t.Fatalf("uncertain effect lost: %v", err)
	}
	for _, steps := range [][]nativeStep{
		{{failure: failure}},
		{nativeTypeRead(t, "T3")},
		{nativeTypeRead(t, "T1"), {mutation: true, response: json.RawMessage(`{"change":{}}`)}},
		{nativeTypeRead(t, "T1"), mutationAck(), {failure: failure}},
		{nativeTypeRead(t, "T1"), mutationAck(), nativeTypeRead(t, "T3")},
		{nativeTypeRead(t, "T1"), mutationAck(), nativeTypeRead(t, "T1")},
	} {
		if _, err := scriptedClient(t, steps...).ApplyOperation(context.Background(), "maddevsio/i247", 1, typeOperation()); err == nil {
			t.Fatal("unproven mutation accepted")
		}
	}
	for _, operation := range []Operation{{Kind: "parent"}, {Kind: "dependency", From: stringValue("A"), To: stringValue("B")}} {
		if _, err := scriptedClient(t).ApplyOperation(context.Background(), "maddevsio/i247", 1, operation); err == nil {
			t.Fatal("invalid relation transition accepted")
		}
	}
}

func peerStep(t *testing.T, repository string) nativeStep {
	t.Helper()
	return nativeStep{contains: "NativePeerScope", variables: map[string]any{"id": "B"}, response: nativeResponse(t, "node", map[string]any{"id": "B", "repository": map[string]any{"nameWithOwner": repository}})}
}

func TestApplyNativeRelationChecksPeerScope(t *testing.T) {
	operation := Operation{Kind: "dependency", Issue: "I1", To: stringValue("B")}
	complete := observedNativeIssue()
	complete.BlockedBy.Nodes = []Reference{{ID: "B", Number: 2, URL: "https://github.com/maddevsio/i247/issues/2", State: "CLOSED"}}
	client := scriptedClient(t, issueStep(t, observedNativeIssue()), peerStep(t, "maddevsio/i247"), mutationAck(), issueStep(t, complete))
	if changed, err := client.ApplyOperation(context.Background(), "maddevsio/i247", 1, operation); err != nil || !changed {
		t.Fatalf("relation mutation: %v %v", changed, err)
	}
	client = scriptedClient(t, issueStep(t, observedNativeIssue()), peerStep(t, "foreign/repo"))
	if _, err := client.ApplyOperation(context.Background(), "maddevsio/i247", 1, operation); err == nil || !strings.Contains(err.Error(), "outside") {
		t.Fatalf("foreign relation accepted: %v", err)
	}
}

func TestNativePeerScopeRefusals(t *testing.T) {
	operation := Operation{Kind: "parent", Issue: "I1", From: stringValue("B")}
	for _, response := range []json.RawMessage{
		json.RawMessage(`{`), json.RawMessage(`{}`),
		nativeResponse(t, "node", nil), nativeResponse(t, "node", map[string]any{"id": "other"}),
	} {
		client := scriptedClient(t, nativeStep{response: response})
		if err := client.requireLocalPeer(context.Background(), "maddevsio/i247", operation); err == nil {
			t.Fatal("unavailable peer admitted")
		}
	}
	failure := errors.New("peer unavailable")
	if err := scriptedClient(t, nativeStep{failure: failure}).requireLocalPeer(context.Background(), "maddevsio/i247", operation); !errors.Is(err, failure) {
		t.Fatal(err)
	}
	client := scriptedClient(t, peerStep(t, "maddevsio/i247"))
	client.CanonicalRepository = func(string) (string, error) { return "", failure }
	if err := client.requireLocalPeer(context.Background(), "maddevsio/i247", operation); err == nil {
		t.Fatal("unproven peer identity accepted")
	}
	client = scriptedClient(t, peerStep(t, "maddevsio/i247"))
	calls := 0
	client.CanonicalRepository = func(value string) (string, error) {
		calls++
		if calls == 2 {
			return "", failure
		}
		return value, nil
	}
	if err := client.requireLocalPeer(context.Background(), "maddevsio/i247", operation); !errors.Is(err, failure) {
		t.Fatal(err)
	}
}

func TestNativeMutationAckSchema(t *testing.T) {
	for _, raw := range []string{`{`, `{}`, `{"change":{"clientMutationId":[]}}`} {
		if err := validateMutationAck(json.RawMessage(raw)); err == nil {
			t.Fatal("unavailable acknowledgement accepted")
		}
	}
	if err := validateMutationAck(json.RawMessage(`{"change":{"clientMutationId":"request"}}`)); err != nil {
		t.Fatal(err)
	}
}
