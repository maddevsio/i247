package native

import "testing"

func TestNativeOperationState(t *testing.T) {
	issue := testNativeIssue()
	issue.Parent = &Reference{ID: "P"}
	issue.BlockedBy.Nodes = []Reference{{ID: "B"}}
	issue.IssueFieldValues.Nodes = []FieldValue{{}, {Field: &Named{ID: "F"}, OptionID: stringValue("O")}, {Field: &Named{ID: "unset"}}}
	for _, test := range []struct {
		name      string
		operation Operation
		want      string
		refused   bool
	}{
		{name: "type complete", operation: Operation{Kind: "type", Issue: "I1", To: stringValue("T1")}, want: "done"},
		{name: "type pending", operation: Operation{Kind: "type", Issue: "I1", From: stringValue("T1"), To: stringValue("T2")}, want: "pending"},
		{name: "type changed", operation: Operation{Kind: "type", Issue: "I1", From: stringValue("other"), To: stringValue("T2")}, refused: true},
		{name: "identity mismatch", operation: Operation{Kind: "type", Issue: "other"}, refused: true},
		{name: "parent complete", operation: Operation{Kind: "parent", Issue: "I1", To: stringValue("P")}, want: "done"},
		{name: "priority complete", operation: Operation{Kind: "priority", Issue: "I1", Field: "F", To: stringValue("O")}, want: "done"},
		{name: "unset priority complete", operation: Operation{Kind: "priority", Issue: "I1", Field: "unset"}, want: "done"},
		{name: "absent priority complete", operation: Operation{Kind: "priority", Issue: "I1", Field: "missing"}, want: "done"},
		{name: "dependency complete", operation: Operation{Kind: "dependency", Issue: "I1", To: stringValue("B")}, want: "done"},
		{name: "dependency pending", operation: Operation{Kind: "dependency", Issue: "I1", To: stringValue("new")}, want: "pending"},
		{name: "dependency remove pending", operation: Operation{Kind: "dependency", Issue: "I1", From: stringValue("B")}, want: "pending"},
		{name: "dependency remove complete", operation: Operation{Kind: "dependency", Issue: "I1", From: stringValue("missing")}, want: "done"},
		{name: "empty dependency", operation: Operation{Kind: "dependency", Issue: "I1"}, want: "done"},
	} {
		t.Run(test.name, func(t *testing.T) {
			got, err := OperationState(issue, test.operation)
			if (err != nil) != test.refused || got != test.want {
				t.Fatalf("got %s, %v", got, err)
			}
		})
	}
	issue.Parent = nil
	issue.IssueType = nil
	for _, kind := range []string{"parent", "type"} {
		if got, err := OperationState(issue, Operation{Kind: kind, Issue: "I1"}); err != nil || got != "done" {
			t.Fatalf("absent %s: %s %v", kind, got, err)
		}
	}
}
