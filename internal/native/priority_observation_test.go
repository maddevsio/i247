package native

import (
	"context"
	"errors"
	"testing"
)

func priorityInventoryStep(t *testing.T, issues ...PriorityIssue) nativeStep {
	t.Helper()
	if issues == nil {
		issues = []PriorityIssue{}
	}
	return nativeStep{contains: "issues(first:10", response: nativeResponse(t, "repository", map[string]any{"issues": Connection[PriorityIssue]{Nodes: issues}})}
}

func TestObserveNativePriorityPolicies(t *testing.T) {
	high := priorityObservation(1, "OPEN", "High")
	high.IssueFieldValues.Nodes[0].OptionID = stringValue("O")
	absent := observedNativeIssue().PriorityIssue
	absent.ID = "I2"
	absent.Number = 2
	absent.URL = "https://github.com/maddevsio/i247/issues/2"
	client := scriptedClient(t, catalogStep(t), priorityInventoryStep(t, high, absent))
	got, err := client.ObservePriorityPolicies(context.Background(), "maddevsio/i247", []PriorityDefinition{{Name: "high"}})
	if err != nil || len(got) != 2 || got[0].Policy == nil || got[0].Policy.Name != "high" || got[1].Policy != nil {
		t.Fatalf("policy observation: %+v %v", got, err)
	}
}

func TestObserveNativePriorityPolicyFailures(t *testing.T) {
	failure := errors.New("observation failed")
	for _, steps := range [][]nativeStep{{{failure: failure}}, {catalogStep(t), {failure: failure}}} {
		client := scriptedClient(t, steps...)
		if _, err := client.ObservePriorityPolicies(context.Background(), "maddevsio/i247", []PriorityDefinition{{Name: "high"}}); !errors.Is(err, failure) {
			t.Fatal(err)
		}
	}
	if _, err := scriptedClient(t, catalogStep(t)).ObservePriorityPolicies(context.Background(), "maddevsio/i247", []PriorityDefinition{{Name: "critical"}}); err == nil {
		t.Fatal("unavailable policy option accepted")
	}
	for _, modify := range []func(*PriorityIssue){func(issue *PriorityIssue) { issue.IssueFieldValues.Nodes[0].Field.ID = "wrong" }, func(issue *PriorityIssue) { issue.IssueFieldValues.Nodes[0].Value = stringValue("unknown") }} {
		issue := priorityObservation(1, "OPEN", "High")
		modify(&issue)
		client := scriptedClient(t, catalogStep(t), priorityInventoryStep(t, issue))
		if _, err := client.ObservePriorityPolicies(context.Background(), "maddevsio/i247", []PriorityDefinition{{Name: "high"}}); err == nil {
			t.Fatal("unproven native policy accepted")
		}
	}
}

func blockingPriorities() []PriorityDefinition {
	yes := true
	return []PriorityDefinition{{Name: "critical", BlocksOtherDeliveries: &yes}, {Name: "high"}}
}

func blockingCatalogStep(t *testing.T) nativeStep {
	t.Helper()
	return nativeStep{contains: CatalogSelection, response: catalogResponse(t, Named{ID: "U", Name: "Urgent"}, Named{ID: "O", Name: "High"})}
}

func TestObserveNativeDeliveryBlocker(t *testing.T) {
	ordinary := priorityObservation(1, "OPEN", "High")
	blocker := priorityObservation(2, "OPEN", "Urgent")
	blocker.ID = "I2"
	blocker.URL = "https://github.com/maddevsio/i247/issues/2"
	client := scriptedClient(t, blockingCatalogStep(t), issueStep(t, Issue{PriorityIssue: ordinary}), priorityInventoryStep(t, blocker))
	got, err := client.ObserveDeliveryBlocker(context.Background(), "maddevsio/i247", 1, blockingPriorities(), nil)
	if err != nil || got.Value != "Delivery blocked by priority: #2" {
		t.Fatalf("guarded blocker: %+v %v", got, err)
	}
	candidate := priorityObservation(1, "OPEN", "Urgent")
	client = scriptedClient(t, blockingCatalogStep(t))
	if got, err := client.ObserveDeliveryBlocker(context.Background(), "maddevsio/i247", 1, blockingPriorities(), &candidate); err != nil || got.Present {
		t.Fatalf("blocking candidate: %+v %v", got, err)
	}
	client = scriptedClient(t)
	if got, err := client.ObserveDeliveryBlocker(context.Background(), "maddevsio/i247", 1, []PriorityDefinition{{Name: "high"}}, nil); err != nil || got.Present {
		t.Fatalf("disabled blocking policy: %+v %v", got, err)
	}
}

func TestObserveNativeDeliveryBlockerFailures(t *testing.T) {
	failure := errors.New("guard observation failed")
	ordinary := priorityObservation(1, "OPEN", "High")
	for _, steps := range [][]nativeStep{{{failure: failure}}, {blockingCatalogStep(t), {failure: failure}}} {
		if _, err := scriptedClient(t, steps...).ObserveDeliveryBlocker(context.Background(), "maddevsio/i247", 1, blockingPriorities(), nil); !errors.Is(err, failure) {
			t.Fatalf("guard failure: %v", err)
		}
	}
	if _, err := scriptedClient(t, catalogStep(t)).ObserveDeliveryBlocker(context.Background(), "maddevsio/i247", 1, blockingPriorities(), nil); err == nil {
		t.Fatal("missing blocking priority accepted")
	}
	for _, candidate := range []PriorityIssue{priorityObservation(1, "OPEN", "unknown"), priorityObservation(1, "OPEN", "High")} {
		if *candidate.IssueFieldValues.Nodes[0].Value == "High" {
			candidate.IssueFieldValues.Nodes[0].Field.ID = "wrong"
		}
		if _, err := scriptedClient(t, blockingCatalogStep(t)).ObserveDeliveryBlocker(context.Background(), "maddevsio/i247", 1, blockingPriorities(), &candidate); err == nil {
			t.Fatal("unproven candidate policy accepted")
		}
	}
	client := scriptedClient(t, blockingCatalogStep(t), nativeStep{failure: failure})
	if _, err := client.ObserveDeliveryBlocker(context.Background(), "maddevsio/i247", 1, blockingPriorities(), &ordinary); !errors.Is(err, failure) {
		t.Fatal(err)
	}
}

func TestObserveNativeDeliveryAdmission(t *testing.T) {
	closed := observedNativeIssue()
	closed.State = "CLOSED"
	closed.IssueType = nil
	open := observedNativeIssue()
	missing := observedNativeIssue()
	missing.IssueType = nil
	for _, test := range []struct {
		issue   Issue
		refused bool
	}{{closed, false}, {open, false}, {missing, true}} {
		got, err := scriptedClient(t, issueStep(t, test.issue)).ObserveDeliveryAdmission(context.Background(), "maddevsio/i247", 1, nil)
		if (err != nil) != test.refused || got.Present {
			t.Fatalf("admission: %+v %v", got, err)
		}
	}
	failure := errors.New("native issue unavailable")
	if _, err := scriptedClient(t, nativeStep{failure: failure}).ObserveDeliveryAdmission(context.Background(), "maddevsio/i247", 1, nil); !errors.Is(err, failure) {
		t.Fatal(err)
	}
}
