package native

import (
	"reflect"
	"testing"
)

func testPriorities() []PriorityDefinition {
	yes := true
	no := false
	rank := 9.5
	return []PriorityDefinition{{Name: "critical", BlocksOtherDeliveries: &yes, CIPrecedence: &yes}, {Name: "high", Rank: &rank}, {Name: "custom", Option: stringValue("Special"), Rank: &rank, BlocksOtherDeliveries: &no}}
}

func TestNativePriorityRankingAndMapping(t *testing.T) {
	priorities := testPriorities()
	ranked := RankedPriorities(priorities)
	if ranked[0].Name != "high" || ranked[1].Name != "custom" || ranked[2].Rank != 3 || priorities[0].Rank != nil {
		t.Fatalf("ranking changed config: %+v", ranked)
	}
	got, err := PriorityOptions(priorities)
	if err != nil || !reflect.DeepEqual(got, map[string]string{"critical": "Urgent", "high": "High", "custom": "Special"}) {
		t.Fatalf("mapping: %v %v", got, err)
	}
	if got, err := TaskPriority(priorities, Optional[string]{}); err != nil || got != "unprioritized" {
		t.Fatalf("absent: %s %v", got, err)
	}
	if got, err := TaskPriority(priorities, Optional[string]{Value: "Special", Present: true}); err != nil || got != "custom" {
		t.Fatalf("custom: %s %v", got, err)
	}
}

func TestNativePriorityPolicyProjection(t *testing.T) {
	priorities := testPriorities()
	policy, err := PriorityPolicy(priorities, Optional[string]{Value: "Urgent", Present: true})
	if err != nil || !policy.Present || !enabled(policy.Value.CIPrecedence) {
		t.Fatalf("policy: %+v %v", policy, err)
	}
	if policy, err := PriorityPolicy(priorities, Optional[string]{}); err != nil || policy.Present {
		t.Fatalf("absent policy: %+v %v", policy, err)
	}
	if _, err := PriorityPolicy(priorities, Optional[string]{Value: "unknown", Present: true}); err == nil {
		t.Fatal("unknown native option granted policy")
	}
}

func TestNativePriorityConfigurationRefusals(t *testing.T) {
	for _, priorities := range [][]PriorityDefinition{
		{{Name: "unknown"}},
		{{Name: "high"}, {Name: "custom", Option: stringValue("High")}},
		{{Name: "high"}, {Name: "high"}},
	} {
		if _, err := TaskPriority(priorities, Optional[string]{Value: "High", Present: true}); err == nil {
			t.Fatal("invalid mappings accepted")
		}
		if err := ValidatePriorityCatalog(priorities, testCatalog()); err == nil {
			t.Fatal("invalid mapping catalog accepted")
		}
	}
	if err := ValidatePriorityCatalog([]PriorityDefinition{{Name: "high"}}, testCatalog()); err != nil {
		t.Fatal(err)
	}
	if err := ValidatePriorityCatalog(testPriorities(), testCatalog()); err == nil {
		t.Fatal("absent native options accepted")
	}
}

func priorityObservation(number int, state, option string) PriorityIssue {
	issue := testNativeIssue().PriorityIssue
	issue.Number = number
	issue.State = state
	if option != "" {
		issue.IssueFieldValues.Nodes = []FieldValue{{Typename: "IssueFieldSingleSelectValue", Field: &Named{ID: "F", Name: "Priority"}, Value: stringValue(option), OptionID: stringValue("O")}}
	}
	return issue
}

func TestNativeDeliveryBlocker(t *testing.T) {
	priorities := testPriorities()
	issues := []PriorityIssue{priorityObservation(1, "CLOSED", "Unknown"), priorityObservation(2, "OPEN", ""), priorityObservation(3, "OPEN", "Urgent"), priorityObservation(4, "OPEN", "Special"), priorityObservation(5, "OPEN", "Urgent")}
	got, err := DeliveryBlocker(priorities, Optional[string]{}, issues, "F")
	if err != nil || !got.Present || got.Value != "Delivery blocked by priority: #3, #5" {
		t.Fatalf("blockers: %+v %v", got, err)
	}
	if got, err := DeliveryBlocker(priorities, Optional[string]{Value: "Urgent", Present: true}, issues, "F"); err != nil || got.Present {
		t.Fatalf("blocking candidate exempted incorrectly: %+v %v", got, err)
	}
	if got, err := DeliveryBlocker(priorities, Optional[string]{}, issues[:2], "F"); err != nil || got.Present {
		t.Fatalf("no blocker: %+v %v", got, err)
	}
	if _, err := DeliveryBlocker(priorities, Optional[string]{Value: "unknown", Present: true}, issues, "F"); err == nil {
		t.Fatal("unknown candidate accepted")
	}
	if _, err := DeliveryBlocker(priorities, Optional[string]{}, issues, "wrong"); err == nil {
		t.Fatal("field mismatch accepted")
	}
	if _, err := DeliveryBlocker(priorities, Optional[string]{}, []PriorityIssue{priorityObservation(1, "OPEN", "unknown")}, "F"); err == nil {
		t.Fatal("unknown blocker accepted")
	}
}
