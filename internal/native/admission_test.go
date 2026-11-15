package native

import (
	"strings"
	"testing"
)

func testNativeIssue() Issue {
	return Issue{PriorityIssue: PriorityIssue{Reference: Reference{ID: "I1", Number: 1, URL: "https://github.com/maddevsio/i247/issues/1", State: "OPEN"}}, IssueType: &Named{ID: "T1", Name: "Task"}}
}

func TestNativeAdmission(t *testing.T) {
	issue := testNativeIssue()
	issue.BlockedBy.Nodes = []Reference{{Number: 2, State: "CLOSED", URL: "closed"}, {Number: 3, State: "OPEN", URL: "open"}}
	dependencies := Dependencies(issue)
	if !dependencies.Complete || len(dependencies.Items) != 2 || !dependencies.Items[0].Satisfied || dependencies.Items[0].State != "closed" || dependencies.Items[1].State != "open" {
		t.Fatalf("unexpected dependencies: %+v", dependencies)
	}
	if _, err := RequireDependencies(issue); err == nil || !strings.Contains(err.Error(), "open") {
		t.Fatalf("open dependency admitted: %v", err)
	}
	issue.BlockedBy.Nodes = issue.BlockedBy.Nodes[:1]
	if got, err := RequireDependencies(issue); err != nil || len(got.Items) != 1 {
		t.Fatalf("closed dependencies rejected: %+v %v", got, err)
	}
	issue.IssueType = nil
	if _, err := RequireDependencies(issue); err == nil {
		t.Fatal("missing type admitted")
	}
	issue.State = "CLOSED"
	if _, err := RequireDependencies(issue); err == nil || !strings.Contains(err.Error(), "Only open") {
		t.Fatalf("closed issue admitted: %v", err)
	}
}

func TestNativePriorityValue(t *testing.T) {
	field := Named{ID: "F", Name: "Priority"}
	valid := FieldValue{Typename: "IssueFieldSingleSelectValue", Field: &field, OptionID: stringValue("O"), Value: stringValue("High")}
	for _, test := range []struct {
		name    string
		fields  []FieldValue
		id      string
		want    string
		refused bool
	}{
		{name: "missing"},
		{name: "unrelated", fields: []FieldValue{{}, {Field: &Named{ID: "X", Name: "Effort"}}}},
		{name: "valid", fields: []FieldValue{valid}, want: "High", id: "F"},
		{name: "without identity constraint", fields: []FieldValue{valid}, want: "High"},
		{name: "wrong id", fields: []FieldValue{valid}, id: "X", refused: true},
		{name: "wrong name", fields: []FieldValue{{Field: &Named{ID: "F", Name: "Effort"}}}, id: "F", refused: true},
		{name: "duplicate", fields: []FieldValue{valid, valid}, refused: true},
		{name: "wrong type", fields: []FieldValue{{Field: &field, Typename: "Other"}}, refused: true},
		{name: "no option", fields: []FieldValue{{Field: &field, Typename: valid.Typename}}, refused: true},
		{name: "empty option", fields: []FieldValue{{Field: &field, Typename: valid.Typename, OptionID: stringValue("")}}, refused: true},
		{name: "no display", fields: []FieldValue{{Field: &field, Typename: valid.Typename, OptionID: valid.OptionID}}, refused: true},
		{name: "empty display", fields: []FieldValue{{Field: &field, Typename: valid.Typename, OptionID: valid.OptionID, Value: stringValue("")}}, refused: true},
	} {
		t.Run(test.name, func(t *testing.T) {
			got, err := Priority(PriorityIssue{IssueFieldValues: Connection[FieldValue]{Nodes: test.fields}}, test.id)
			if (err != nil) != test.refused {
				t.Fatalf("value=%v err=%v", got, err)
			}
			if test.want != "" && (!got.Present || got.Value != test.want) {
				t.Fatalf("got %v want %s", got, test.want)
			}
		})
	}
}

func testCatalog() Catalog {
	return Catalog{Field: PriorityField{ID: "F", Options: []Named{{ID: "O", Name: "High"}}}, Types: []Named{{ID: "T1", Name: "Task"}, {ID: "T2", Name: "Bug"}}}
}

func TestNativeDefinitions(t *testing.T) {
	catalog := testCatalog()
	if got, err := Option(catalog, "High"); err != nil || got != "O" {
		t.Fatalf("option: %s %v", got, err)
	}
	if got, err := IssueType(catalog, "Bug"); err != nil || got != "T2" {
		t.Fatalf("type: %s %v", got, err)
	}
	if _, err := IssueType(catalog, "Absent"); err == nil {
		t.Fatal("missing type accepted")
	}
	catalog.Field.Options = append(catalog.Field.Options, catalog.Field.Options[0])
	if _, err := Option(catalog, "High"); err == nil {
		t.Fatal("ambiguous option accepted")
	}
}
