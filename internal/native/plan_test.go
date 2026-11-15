package native

import (
	"reflect"
	"testing"
)

func TestPlanNativeOmissionAndClear(t *testing.T) {
	issue := testNativeIssue()
	issue.Parent = &Reference{ID: "old"}
	issue.IssueFieldValues.Nodes = []FieldValue{{Typename: "IssueFieldSingleSelectValue", Field: &Named{ID: "F", Name: "Priority"}, OptionID: stringValue("O"), Value: stringValue("High")}}
	if got, err := PlanNative(issue, Intent{}, testCatalog()); err != nil || len(got) != 0 {
		t.Fatalf("omission changed state: %+v %v", got, err)
	}
	intent := Intent{Priority: Change[string]{Set: true}, Type: Change[string]{Set: true}, Parent: Change[Reference]{Set: true}}
	want := []Operation{{Kind: "parent", Issue: "I1", From: stringValue("old")}, {Kind: "priority", Issue: "I1", Field: "F", From: stringValue("O")}, {Kind: "type", Issue: "I1", From: stringValue("T1")}}
	assertNativePlan(t, issue, intent, want)
	issue.Parent = nil
	issue.IssueType = nil
	issue.IssueFieldValues.Nodes = nil
	if got, err := PlanNative(issue, intent, testCatalog()); err != nil || len(got) != 0 {
		t.Fatalf("already clear: %+v %v", got, err)
	}
}

func TestPlanNativeOrderingAndInverseEdges(t *testing.T) {
	issue := testNativeIssue()
	issue.Parent = &Reference{ID: "old"}
	issue.BlockedBy.Nodes = []Reference{{ID: "remove"}, {ID: "keep"}}
	issue.Blocking.Nodes = []Reference{{ID: "inverse-remove"}}
	desired := []Reference{{ID: "keep"}, {ID: "add"}}
	blocking := []Reference{{ID: "inverse-add"}}
	intent := Intent{Priority: Change[string]{Set: true, Value: stringValue("High")}, Type: Change[string]{Set: true, Value: stringValue("Bug")}, Parent: Change[Reference]{Set: true, Value: &Reference{ID: "new"}}, BlockedBy: &desired, Blocking: &blocking}
	want := []Operation{
		{Kind: "parent", Issue: "I1", From: stringValue("old")},
		{Kind: "dependency", Issue: "I1", From: stringValue("remove")},
		{Kind: "dependency", Issue: "inverse-remove", From: stringValue("I1")},
		{Kind: "parent", Issue: "I1", To: stringValue("new")},
		{Kind: "dependency", Issue: "I1", To: stringValue("add")},
		{Kind: "dependency", Issue: "inverse-add", To: stringValue("I1")},
		{Kind: "priority", Issue: "I1", Field: "F", To: stringValue("O")},
		{Kind: "type", Issue: "I1", From: stringValue("T1"), To: stringValue("T2")},
	}
	assertNativePlan(t, issue, intent, want)
	if err := RequireCatalogPlan(want, testCatalog()); err != nil {
		t.Fatal(err)
	}
}

func TestPlanNativeUnchangedAndRefusals(t *testing.T) {
	issue := testNativeIssue()
	issue.Parent = &Reference{ID: "P"}
	issue.IssueFieldValues.Nodes = []FieldValue{{Typename: "IssueFieldSingleSelectValue", Field: &Named{ID: "F", Name: "Priority"}, OptionID: stringValue("O"), Value: stringValue("High")}}
	intent := Intent{Priority: Change[string]{Set: true, Value: stringValue("High")}, Type: Change[string]{Set: true, Value: stringValue("Task")}, Parent: Change[Reference]{Set: true, Value: &Reference{ID: "P"}}}
	if got, err := PlanNative(issue, intent, testCatalog()); err != nil || len(got) != 0 {
		t.Fatalf("unchanged: %+v %v", got, err)
	}
	self := []Reference{{ID: issue.ID}}
	duplicate := []Reference{{ID: "X"}, {ID: "X"}}
	for _, bad := range []Intent{
		{Priority: Change[string]{Set: true, Value: stringValue("Absent")}},
		{Type: Change[string]{Set: true, Value: stringValue("Absent")}},
		{Parent: Change[Reference]{Set: true, Value: &issue.Reference}},
		{BlockedBy: &self},
		{Blocking: &duplicate},
	} {
		if _, err := PlanNative(issue, bad, testCatalog()); err == nil {
			t.Fatalf("invalid intent accepted: %+v", bad)
		}
	}
	issue.IssueFieldValues.Nodes = append(issue.IssueFieldValues.Nodes, issue.IssueFieldValues.Nodes[0])
	if _, err := PlanNative(issue, intent, testCatalog()); err == nil {
		t.Fatal("ambiguous priority accepted")
	}
}

func TestPlanBindingsAndCatalogConstraints(t *testing.T) {
	plan := Plan{Targets: map[string]Target{"I1": {Repository: "maddevsio/i247", Number: 1}}}
	if got, err := PlanTarget(plan, "I1"); err != nil || got.Number != 1 {
		t.Fatalf("target: %+v %v", got, err)
	}
	if _, err := PlanTarget(plan, "missing"); err == nil {
		t.Fatal("missing target accepted")
	}
	for _, operation := range []Operation{
		{Kind: "priority", Field: "other"},
		{Kind: "priority", Field: "F", To: stringValue("unknown")},
		{Kind: "type", To: stringValue("unknown")},
	} {
		if err := RequireCatalogPlan([]Operation{operation}, testCatalog()); err == nil {
			t.Fatalf("unapproved mutation: %+v", operation)
		}
	}
	if err := RequireCatalogPlan([]Operation{{Kind: "type"}, {Kind: "priority", Field: "F"}}, testCatalog()); err != nil {
		t.Fatal(err)
	}
}

func assertNativePlan(t *testing.T, issue Issue, intent Intent, want []Operation) {
	t.Helper()
	got, err := PlanNative(issue, intent, testCatalog())
	if err != nil {
		t.Fatal(err)
	}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("plan: got %+v want %+v", got, want)
	}
}
