package policy

import (
	"errors"
	"testing"

	"github.com/maddevsio/i247/internal/fault"
)

func TestSelectorCapabilitiesAndReleasedWriter(t *testing.T) {
	roles := RolePermissions{"steward": {"github.update", "config.operational"}, "reader": {}}
	actor := Selector{Role: "steward", Session: "actual-thread"}
	if err := Authorize(roles, actor, "github.update", "config.operational"); err != nil {
		t.Fatal(err)
	}
	for _, evidence := range []WriterRequest{{Actor: actor, Capabilities: []string{"github.update"}, Released: true}, {Actor: actor, Capabilities: []string{"github.update"}, TestFixture: true}} {
		if err := AuthorizeWriter(roles, evidence); err != nil {
			t.Fatal(err)
		}
	}
	if err := Authorize(roles, actor); err != nil {
		t.Fatal(err)
	}
	for _, test := range []struct {
		actor        Selector
		capabilities []string
	}{
		{Selector{Role: "unknown", Session: "actual"}, []string{"github.update"}},
		{Selector{Role: "steward", Session: " "}, []string{"github.update"}},
		{Selector{Role: "reader", Session: "actual"}, []string{"github.update"}},
		{actor, []string{"github.update", "verification.run"}},
		{Selector{}, nil},
	} {
		var refusal fault.Refusal
		if err := Authorize(roles, test.actor, test.capabilities...); !errors.As(err, &refusal) {
			t.Fatalf("invalid authority accepted: %v", err)
		}
	}
}

func TestWriterRefusesBeforeEffect(t *testing.T) {
	roles := RolePermissions{"steward": {"github.update"}}
	writes := 0
	for _, request := range []WriterRequest{
		{Actor: Selector{Role: "steward", Session: "actual"}, Capabilities: []string{"github.update"}},
		{Actor: Selector{Role: "unknown", Session: "actual"}, Capabilities: []string{"github.update"}, Released: true},
		{Actor: Selector{Role: "steward", Session: "actual"}, Released: true},
	} {
		if err := AuthorizeWriter(roles, request); err == nil {
			writes++
		}
	}
	if writes != 0 {
		t.Fatal("write passed unauthorized admission")
	}
}
