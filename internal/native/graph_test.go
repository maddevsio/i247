package native

import (
	"context"
	"errors"
	"reflect"
	"testing"
)

func TestNativeGraphExpansionAndDelta(t *testing.T) {
	issue := testNativeIssue()
	issue.Parent = &Reference{ID: "P"}
	issue.BlockedBy.Nodes = []Reference{{ID: "B"}}
	issue.Blocking.Nodes = []Reference{{ID: "skip"}, {ID: "C"}}
	b := testNativeIssue()
	b.ID = "B"
	b.BlockedBy.Nodes = []Reference{{ID: "P"}}
	p := testNativeIssue()
	p.ID = "P"
	c := testNativeIssue()
	c.ID = "C"
	c.BlockedBy.Nodes = []Reference{{ID: "P"}}
	observed := map[string]Issue{"B": b, "P": p, "C": c}
	var calls []string
	resolver := func(_ context.Context, reference Reference) (Issue, error) {
		calls = append(calls, reference.ID)
		return observed[reference.ID], nil
	}
	operations := []Operation{{Kind: "parent", Issue: "I1", From: stringValue("P")}, {Kind: "parent", Issue: "I1", To: stringValue("B")}, {Kind: "dependency", Issue: "C", To: stringValue("B")}, {Kind: "type", Issue: "I1", To: stringValue("T2")}}
	got, err := Graph(context.Background(), []Issue{issue, issue}, operations, resolver)
	if err != nil {
		t.Fatal(err)
	}
	var ids []string
	for _, item := range got {
		ids = append(ids, item.ID)
	}
	if !reflect.DeepEqual(ids, []string{"I1", "B", "P", "C"}) || !reflect.DeepEqual(calls, []string{"B", "P", "C"}) {
		t.Fatalf("graph=%v observations=%v", ids, calls)
	}
	// The planner must not mutate the caller's relation evidence.
	if issue.Parent.ID != "P" || len(issue.BlockedBy.Nodes) != 1 {
		t.Fatal("graph changed source observations")
	}
}

func TestNativeGraphRefusals(t *testing.T) {
	failure := errors.New("observation unavailable")
	fail := func(context.Context, Reference) (Issue, error) { return Issue{}, failure }
	issue := testNativeIssue()
	issue.BlockedBy.Nodes = []Reference{{ID: "B"}}
	if _, err := Graph(context.Background(), []Issue{issue}, nil, fail); !errors.Is(err, failure) {
		t.Fatalf("expand failure: %v", err)
	}
	issue.BlockedBy.Nodes = nil
	issue.Blocking.Nodes = []Reference{{ID: "B"}}
	if _, err := Graph(context.Background(), []Issue{issue}, []Operation{{Kind: "type", Issue: "B"}}, fail); !errors.Is(err, failure) {
		t.Fatalf("operation observation failure: %v", err)
	}
	if _, err := Graph(context.Background(), []Issue{issue}, []Operation{{Kind: "type", Issue: "absent"}}, fail); err == nil {
		t.Fatal("unknown operation admitted")
	}
	if _, err := Graph(context.Background(), []Issue{issue}, []Operation{{Kind: "dependency", Issue: "I1", To: stringValue("absent")}}, fail); err == nil {
		t.Fatal("unknown target admitted")
	}
}

func TestNativeGraphExistingCyclesAndRemoval(t *testing.T) {
	for _, kind := range []string{"parent", "dependency"} {
		t.Run(kind, func(t *testing.T) {
			a := testNativeIssue()
			b := testNativeIssue()
			b.ID = "B"
			if kind == "parent" {
				a.Parent = &Reference{ID: "B"}
				b.Parent = &Reference{ID: "I1"}
			} else {
				a.BlockedBy.Nodes = []Reference{{ID: "B"}}
				b.BlockedBy.Nodes = []Reference{{ID: "I1"}}
			}
			resolver := func(context.Context, Reference) (Issue, error) { return b, nil }
			if _, err := Graph(context.Background(), []Issue{a}, nil, resolver); err == nil {
				t.Fatal("existing cycle ignored")
			}
			if _, err := Graph(context.Background(), []Issue{a}, []Operation{{Kind: kind, Issue: "I1", From: stringValue("B")}}, resolver); err != nil {
				t.Fatalf("cycle removal refused: %v", err)
			}
		})
	}
}

func TestNativeGraphSecondExpansionFailure(t *testing.T) {
	issue := testNativeIssue()
	issue.Blocking.Nodes = []Reference{{ID: "C"}}
	c := testNativeIssue()
	c.ID = "C"
	c.Parent = &Reference{ID: "P"}
	failure := errors.New("parent unavailable")
	resolver := func(_ context.Context, reference Reference) (Issue, error) {
		if reference.ID == "C" {
			return c, nil
		}
		return Issue{}, failure
	}
	if _, err := Graph(context.Background(), []Issue{issue}, []Operation{{Kind: "type", Issue: "C"}}, resolver); !errors.Is(err, failure) {
		t.Fatalf("second expansion failure: %v", err)
	}
}

func TestNativeGraphRelationIdentity(t *testing.T) {
	issue := testNativeIssue()
	issue.Parent = &Reference{ID: "expected"}
	resolver := func(context.Context, Reference) (Issue, error) { return testNativeIssue(), nil }
	if _, err := Graph(context.Background(), []Issue{issue}, nil, resolver); err == nil {
		t.Fatal("relation identity mismatch accepted")
	}
}
