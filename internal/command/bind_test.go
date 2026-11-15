package command

import (
	"context"
	"reflect"
	"testing"
)

func TestBindReplacement(t *testing.T) {
	t.Parallel()
	registry := &Registry{}
	if err := registry.Register(Descriptor{Name: "config", Ready: true}); err != nil {
		t.Fatal(err)
	}
	requireNoDispatch(t, registry, "config")
	var called string
	for _, name := range []string{"original", "replacement"} {
		handler := func(context.Context, Request) error { called = name; return nil }
		requireBinding(t, registry, "config", handler)
		resolved, ready := registry.Handler("config")
		if !ready {
			t.Fatal("bound ready handler unavailable")
		}
		if err := resolved(context.Background(), Request{}); err != nil {
			t.Fatal(err)
		}
		if called != name {
			t.Fatalf("old binding retained: %s", called)
		}
	}
	if !reflect.DeepEqual(registry.Capabilities(), []string{"config"}) {
		t.Fatal("bound ready capability missing")
	}
	requireBinding(t, registry, "config", nil)
	requireNoDispatch(t, registry, "config")
}

func TestBindReadiness(t *testing.T) {
	t.Parallel()
	registry := &Registry{}
	if err := registry.Bind("unknown", nil); err == nil {
		t.Fatal("binding created an unknown descriptor")
	}
	requireNoDispatch(t, registry, "unknown")
	if err := RegisterCommands(registry); err != nil {
		t.Fatal(err)
	}
	requireBinding(t, registry, "command-help", func(context.Context, Request) error { return nil })
	requireNoDispatch(t, registry, "command-help")
}

func requireBinding(t *testing.T, registry *Registry, name string, handler Handler) {
	t.Helper()
	if err := registry.Bind(name, handler); err != nil {
		t.Fatal(err)
	}
}

func requireNoDispatch(t *testing.T, registry *Registry, name string) {
	t.Helper()
	handler, ready := registry.Handler(name)
	if ready || handler != nil || len(registry.Capabilities()) != 0 {
		t.Fatalf("inactive descriptor dispatched: %s", name)
	}
}
