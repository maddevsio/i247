package command

import (
	"bytes"
	"context"
	"errors"
	"io"
	"reflect"
	"testing"
)

func TestHandlerBoundaries(t *testing.T) {
	t.Parallel()
	registry := &Registry{}
	cause := errors.New("persisted effect needs explicit recovery")
	var output, diagnostics bytes.Buffer
	request := Request{
		Directory: "/caller/repository", Arguments: []string{"config", "show"},
		Stdin: bytes.NewBufferString("request body"), Stdout: &output, Stderr: &diagnostics,
	}
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	handler := func(received context.Context, input Request) error {
		if received != ctx || input.Directory != request.Directory || !reflect.DeepEqual(input.Arguments, request.Arguments) {
			t.Fatal("invocation changed at dispatch")
		}
		if _, err := io.Copy(input.Stdout, input.Stdin); err != nil {
			t.Fatal(err)
		}
		if _, err := io.WriteString(input.Stderr, "progress"); err != nil {
			t.Fatal(err)
		}
		return cause
	}
	if err := registry.Register(Descriptor{Name: "config", Ready: true, Handler: handler}); err != nil {
		t.Fatal(err)
	}
	resolved, ready := registry.Handler("config")
	if !ready || resolved == nil {
		t.Fatal("complete handler unavailable")
	}
	if err := resolved(ctx, request); !errors.Is(err, cause) {
		t.Fatalf("failure cause lost: %v", err)
	}
	if output.String() != "request body" || diagnostics.String() != "progress" {
		t.Fatal("invocation streams changed")
	}
}

func TestHandlerReadiness(t *testing.T) {
	t.Parallel()
	registry := &Registry{}
	if err := registry.Register(Descriptor{Name: "config", Ready: true}); err == nil {
		t.Fatal("ready descriptor without execution code accepted")
	}
	if err := RegisterCommands(registry); err != nil {
		t.Fatal(err)
	}
	for _, name := range []string{"unknown", "command-help"} {
		if handler, ready := registry.Handler(name); ready || handler != nil {
			t.Fatalf("unready handler dispatched: %s", name)
		}
	}
}
