package policy

import (
	"errors"
	"testing"

	"github.com/maddevsio/i247/internal/fault"
)

func TestPinnedAuthorizationRefusesBeforeWrites(t *testing.T) {
	permissions := RolePermissions{"steward": {"github.update"}}
	actor := Selector{Role: "steward", Session: "actual-thread"}
	writeCalls := 0
	for _, check := range []func() error{
		func() error { return Authorize(permissions, actor, "github.update") },
		func() error {
			return AuthorizeWriter(permissions, WriterRequest{Actor: actor, Capabilities: []string{"github.update"}, Released: true})
		},
	} {
		err := check()
		if err == nil {
			writeCalls++
		}
		var refusal fault.Refusal
		if !errors.As(err, &refusal) {
			t.Fatal("unimplemented authority granted a write")
		}
	}
	if writeCalls != 0 {
		t.Fatal("write occurred before authorization")
	}
}
