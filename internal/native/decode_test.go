package native

import (
	"encoding/json"
	"strings"
	"testing"
)

func TestNativeProjectionSchemaRefusesUnavailableFacts(t *testing.T) {
	valid := string(rawNative(t, observedNativeIssue()))
	for _, entry := range []struct{ from, to string }{
		{`"id":"I1"`, `"id":""`},
		{`"number":1`, `"number":0`},
		{`"number":1`, `"number":"1"`},
		{`"number":1`, `"number":1.5`},
		{`"state":"OPEN"`, `"state":"unknown"`},
		{`"url":"https://github.com/maddevsio/i247/issues/1"`, `"url":"invalid"`},
		{`"parent":null,`, ``},
		{`"parent":null`, `"parent":[]`},
		{`"issueType":{"id":"T1","name":"Task"}`, `"issueType":{"id":"T1","name":""}`},
		{`"blockedBy":{"nodes":[]`, `"blockedBy":{"nodes":null`},
		{`"hasNextPage":false`, `"hasNextPage":null`},
		{`"hasNextPage":false,`, ``},
		{`"endCursor":null`, `"endCursor":[]`},
	} {
		input := strings.Replace(valid, entry.from, entry.to, 1)
		if input == valid {
			t.Fatalf("fixture replacement did not match %s", entry.from)
		}
		if _, err := DecodeIssue(json.RawMessage(input)); err == nil {
			t.Fatalf("invalid native projection: %s", input)
		}
	}
	for _, input := range []json.RawMessage{nil, json.RawMessage(`{`), json.RawMessage(`{}`)} {
		if _, err := DecodeIssue(input); err == nil {
			t.Fatal("missing issue accepted")
		}
		if _, err := DecodePriorityIssue(input); err == nil {
			t.Fatal("missing priority accepted")
		}
	}
}

func TestNativeFieldValueSchema(t *testing.T) {
	for _, input := range []string{
		`{}`, `{"__typename":"IssueFieldSingleSelectValue"}`,
		`{"__typename":"Other","field":null}`, `{"__typename":"Other","field":{"id":"","name":"Priority"}}`,
		`{"__typename":"Other","optionId":[]}`, `{"__typename":"Other","value":null}`,
	} {
		value, err := parseDomainJSON([]byte(input))
		if err != nil {
			t.Fatal(err)
		}
		if fieldValueShape(value) {
			t.Fatalf("invalid field observation accepted: %s", input)
		}
	}
	for _, input := range []string{`{"__typename":"Other"}`, `{"__typename":"Other","optionId":null}`, `{"__typename":"Other","value":""}`} {
		value, err := parseDomainJSON([]byte(input))
		if err != nil {
			t.Fatal(err)
		}
		if !fieldValueShape(value) {
			t.Fatalf("valid optional observation rejected: %s", input)
		}
	}
	issue := observedNativeIssue()
	issue.Blocking.Nodes = []Reference{{ID: "B", Number: 2, State: "bad", URL: "https://github.com/maddevsio/i247/issues/2"}}
	if _, err := DecodeIssue(rawNative(t, issue)); err == nil {
		t.Fatal("invalid related issue accepted")
	}
	issue = observedNativeIssue()
	issue.Parent = &Reference{ID: "B", Number: 2, State: "OPEN", URL: "https://github.com/maddevsio/i247/issues/2"}
	if _, err := DecodeIssue(rawNative(t, issue)); err != nil {
		t.Fatal(err)
	}
	issue.IssueType = nil
	if _, err := DecodeIssue(rawNative(t, issue)); err != nil {
		t.Fatal(err)
	}
}
