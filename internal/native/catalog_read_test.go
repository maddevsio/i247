package native

import (
	"context"
	"encoding/json"
	"errors"
	"strings"
	"testing"
)

func catalogResponse(t *testing.T, options ...Named) json.RawMessage {
	t.Helper()
	if options == nil {
		options = []Named{{ID: "O", Name: "High"}}
	}
	return nativeResponse(t, "organization", map[string]any{
		"issueFields": Connection[CatalogField]{Nodes: []CatalogField{{Typename: "IssueFieldSingleSelect", ID: "F", Name: "Priority", Options: options}}},
		"issueTypes":  Connection[CatalogType]{Nodes: []CatalogType{{Named: Named{ID: "T1", Name: "Task"}, IsEnabled: true}, {Named: Named{ID: "T2", Name: "Disabled"}, IsEnabled: false}}},
	})
}

func catalogStep(t *testing.T) nativeStep {
	t.Helper()
	return nativeStep{contains: CatalogSelection, variables: map[string]any{"owner": "maddevsio"}, response: catalogResponse(t)}
}

func TestNativeCatalogFreshAndReused(t *testing.T) {
	for _, reused := range []bool{false, true} {
		var client Client
		var observed json.RawMessage
		if reused {
			client = scriptedClient(t)
			observed = catalogResponse(t)
		} else {
			client = scriptedClient(t, catalogStep(t))
		}
		got, err := client.ReadCatalog(context.Background(), "maddevsio/i247", observed)
		if err != nil || got.Field.ID != "F" || len(got.Types) != 1 || got.Types[0].Name != "Task" {
			t.Fatalf("catalog: %+v %v", got, err)
		}
	}
}

func TestNativeCatalogContinuesDefinitions(t *testing.T) {
	initial := nativeResponse(t, "organization", map[string]any{
		"issueFields": Connection[CatalogField]{Nodes: []CatalogField{{Typename: "Other", Name: "Effort"}}},
		"issueTypes":  Connection[CatalogType]{Nodes: []CatalogType{}},
	})
	client := scriptedClient(t,
		nativeStep{contains: "issueFields(first:10,after:$cursor)", variables: map[string]any{"owner": "maddevsio", "cursor": "fields"}, response: nativeResponse(t, "organization", map[string]any{"issueFields": Connection[CatalogField]{Nodes: []CatalogField{{Typename: "IssueFieldSingleSelect", ID: "F", Name: "Priority", Options: []Named{{ID: "O", Name: "High"}}}}}})},
		nativeStep{contains: "issueTypes(first:10,after:$cursor)", variables: map[string]any{"owner": "maddevsio", "cursor": "types"}, response: nativeResponse(t, "organization", map[string]any{"issueTypes": Connection[CatalogType]{Nodes: []CatalogType{{Named: Named{ID: "T", Name: "Task"}, IsEnabled: true}}}})},
	)
	client.Fields = scheduledPages[CatalogField](nil, stringValue("fields"))
	client.Types = scheduledPages[CatalogType](nil, stringValue("types"))
	got, err := client.ReadCatalog(context.Background(), "maddevsio/i247", initial)
	if err != nil || got.Field.ID != "F" || len(got.Types) != 1 {
		t.Fatalf("catalog pages: %+v %v", got, err)
	}
}

func TestNativeCatalogObservationFailures(t *testing.T) {
	failure := errors.New("catalog unavailable")
	client := scriptedClient(t)
	if _, err := client.ReadCatalog(context.Background(), "invalid", nil); err == nil {
		t.Fatal("invalid repository accepted")
	}
	client = scriptedClient(t, nativeStep{failure: failure})
	if _, err := client.ReadCatalog(context.Background(), "maddevsio/i247", nil); !errors.Is(err, failure) {
		t.Fatal(err)
	}
	valid := string(catalogResponse(t))
	for _, raw := range []string{`{`, `{}`, strings.Replace(valid, `"cost":1`, `"cost":-1`, 1), strings.Replace(valid, `"issueFields":{`, `"issueFields":null,"ignored":{`, 1), strings.Replace(valid, `"issueTypes":{`, `"issueTypes":null,"ignored":{`, 1)} {
		if _, err := scriptedClient(t).ReadCatalog(context.Background(), "maddevsio/i247", json.RawMessage(raw)); err == nil {
			t.Fatalf("unavailable catalog accepted: %s", raw)
		}
	}
	client = scriptedClient(t)
	client.Fields = func(context.Context, func(context.Context, *string) (Connection[CatalogField], error)) ([]CatalogField, error) {
		return nil, failure
	}
	if _, err := client.ReadCatalog(context.Background(), "maddevsio/i247", catalogResponse(t)); !errors.Is(err, failure) {
		t.Fatal(err)
	}
	client = scriptedClient(t)
	client.Types = func(context.Context, func(context.Context, *string) (Connection[CatalogType], error)) ([]CatalogType, error) {
		return nil, failure
	}
	if _, err := client.ReadCatalog(context.Background(), "maddevsio/i247", catalogResponse(t)); !errors.Is(err, failure) {
		t.Fatal(err)
	}
	client = scriptedClient(t, nativeStep{failure: failure})
	client.Fields = scheduledPages[CatalogField](stringValue("next"))
	if _, err := client.ReadCatalog(context.Background(), "maddevsio/i247", catalogResponse(t)); !errors.Is(err, failure) {
		t.Fatal(err)
	}
}

func TestNativeCatalogDefinitionRefusals(t *testing.T) {
	for _, fields := range [][]CatalogField{
		{},
		{{Typename: "IssueFieldSingleSelect", ID: "F", Name: "Other", Options: []Named{}}},
		{{Typename: "Other", ID: "F", Name: "Priority", Options: []Named{}}},
		{{Typename: "IssueFieldSingleSelect", Name: "Priority", Options: []Named{}}},
		{{Typename: "IssueFieldSingleSelect", ID: "F", Name: "Priority"}},
		{{Typename: "IssueFieldSingleSelect", ID: "F", Name: "Priority", Options: []Named{{ID: "O", Name: "High"}}}, {Typename: "IssueFieldSingleSelect", ID: "G", Name: "Priority", Options: []Named{{ID: "O", Name: "High"}}}},
	} {
		raw := nativeResponse(t, "organization", map[string]any{"issueFields": Connection[CatalogField]{Nodes: fields}, "issueTypes": Connection[CatalogType]{Nodes: []CatalogType{}}})
		if _, err := scriptedClient(t).ReadCatalog(context.Background(), "maddevsio/i247", raw); err == nil {
			t.Fatal("ambiguous or unavailable Priority field accepted")
		}
	}
}

func TestNativeCatalogFieldSchema(t *testing.T) {
	for _, raw := range []string{`{}`, `{"__typename":"Other","id":false}`, `{"__typename":"Other","options":null}`, `{"__typename":"Other","options":[{}]}`} {
		value, err := parseDomainJSON([]byte(raw))
		if err != nil {
			t.Fatal(err)
		}
		if catalogFieldShape(value) {
			t.Fatalf("bad catalog field accepted: %s", raw)
		}
	}
	for _, raw := range []string{`{}`, `{"id":"T","name":"Task"}`} {
		value, err := parseDomainJSON([]byte(raw))
		if err != nil {
			t.Fatal(err)
		}
		if catalogTypeShape(value) {
			t.Fatalf("bad issue type accepted: %s", raw)
		}
	}
}
