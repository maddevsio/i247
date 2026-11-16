package configstore

import (
	"bytes"
	"context"
	"errors"
	"io"
	"strings"
	"testing"

	"github.com/maddevsio/i247/internal/command"
)

func handlerEnvironment(store Store) Environment {
	return Environment{Filesystem: configFiles{data: map[string][]byte{"/repo/i247.yaml": []byte(minimalConfig)}}, Store: func(context.Context, Document, string) (Store, string, error) { return store, "file", nil }, ReleasedWriter: func(context.Context, Document, string) error { return nil }}
}

func invoke(t *testing.T, environment Environment, arguments []string, input string) (string, error) {
	t.Helper()
	var output bytes.Buffer
	err := NewHandler(environment)(context.Background(), command.Request{Directory: "/repo", Arguments: append([]string{"config"}, arguments...), Stdin: strings.NewReader(input), Stdout: &output, Stderr: io.Discard})
	return output.String(), err
}

func TestHandlerShowSetUnset(t *testing.T) {
	store := &memoryStore{}
	environment := handlerEnvironment(store)
	for _, args := range [][]string{
		{"show", "--project", "example", "--format", "json"},
		{"show", "--project", "example"},
		{"--input", "-", "--format", "json"},
		{"set", "--project", "example", "--role", "steward", "--session", "actual", "--key", "ci.runners", "--value", "3"},
		{"unset", "--project", "example", "--role", "steward", "--session", "actual", "--key", "ci.runners"},
	} {
		output, err := invoke(t, environment, args, `{"command":"show","project":"example"}`)
		if err != nil || !strings.Contains(output, "ci.runners") {
			t.Fatalf("%v: %q %v", args, output, err)
		}
	}
	if store.writes != 1 {
		t.Fatal(store.writes)
	}
	environment = handlerEnvironment(nil)
	if _, err := invoke(t, environment, []string{"show", "--project", "example"}, ""); err != nil {
		t.Fatal(err)
	}
	registry := &command.Registry{}
	if err := RegisterCommands(registry); err != nil {
		t.Fatal(err)
	}
	if err := registry.Bind("config", NewHandler(environment)); err != nil {
		t.Fatal(err)
	}
	if _, ready := registry.Handler("config"); ready {
		t.Fatal("binding bypassed incomplete-slice readiness")
	}
	if len(registry.Capabilities()) != 0 {
		t.Fatal("incomplete slice advertised")
	}
	if err := RegisterCommands(registry); err == nil {
		t.Fatal("duplicate registration accepted")
	}
}

func TestHandlerRefusesBeforeWrite(t *testing.T) {
	store := &memoryStore{}
	environment := handlerEnvironment(store)
	base := []string{"set", "--project", "example", "--role", "steward", "--session", "actual", "--key", "ci.runners", "--value", "3"}
	for _, args := range [][]string{
		{"set", "--project", "example"},
		{"unset", "--project", "example", "--role", "steward", "--session", "actual", "--key", "ci.runners", "--value", "2"},
		{"set", "--project", "example", "--role", "unknown", "--session", "actual", "--key", "ci.runners", "--value", "3"},
		{"set", "--project", "example", "--role", "steward", "--session", "actual", "--key", "ci.runners", "--value", "[invalid"},
		{"set", "--project", "example", "--role", "steward", "--session", "actual", "--key", "root", "--value", "bad"},
	} {
		if _, err := invoke(t, environment, args, ""); err == nil {
			t.Fatalf("accepted %v", args)
		}
	}
	environment.ReleasedWriter = func(context.Context, Document, string) error { return errors.New("unreleased writer") }
	if _, err := invoke(t, environment, base, ""); err == nil {
		t.Fatal("unreleased writer accepted")
	}
	if store.writes != 0 {
		t.Fatal("wrote before validation")
	}
	environment = handlerEnvironment(nil)
	if _, err := invoke(t, environment, base, ""); err == nil {
		t.Fatal("wrote without store")
	}
}

func TestRequestRefusals(t *testing.T) {
	environment := handlerEnvironment(nil)
	for _, test := range []struct {
		args    []string
		payload string
	}{
		{[]string{"show", "extra"}, ""},
		{[]string{"--project"}, ""},
		{[]string{"show"}, ""},
		{[]string{"show", "--project", "example", "--key", "ci.runners"}, ""},
		{[]string{"show", "--project", "example", "--format", "unsupported"}, ""},
		{[]string{"--input", "-"}, `{"command":"show","project":"example","unexpected":"bad"}`},
		{[]string{"--input", "-"}, `{"command":"show","project":"example","role":"steward"}`},
		{[]string{"--input", "-"}, `{"command":"show","project":3}`},
		{[]string{"--input", "-"}, `not json`},
		{[]string{"--input", "file.json"}, ""},
		{[]string{"unknown", "--project", "example"}, ""},
	} {
		if _, err := invoke(t, environment, test.args, test.payload); err == nil {
			t.Fatalf("accepted %+v", test)
		}
	}
}
