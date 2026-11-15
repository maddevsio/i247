package command

import (
	"context"
	"reflect"
	"testing"
)

func TestRegistry(t *testing.T) {
	t.Parallel()
	registry := &Registry{}
	if err := RegisterCommands(registry); err != nil {
		t.Fatal(err)
	}
	if got := registry.Capabilities(); !reflect.DeepEqual(got, []string{}) {
		t.Fatalf("incomplete slice dispatched: %v", got)
	}
	for _, name := range []string{"verify", "config"} {
		if err := registry.Register(Descriptor{Name: name, Ready: true, Handler: func(context.Context, Request) error { return nil }}); err != nil {
			t.Fatal(err)
		}
	}
	if got := registry.Capabilities(); !reflect.DeepEqual(got, []string{"config", "verify"}) {
		t.Fatalf("unstable capabilities: %v", got)
	}
	if err := registry.Register(Descriptor{Name: "command-help", Ready: true}); err == nil {
		t.Fatal("duplicate command accepted")
	}
}
