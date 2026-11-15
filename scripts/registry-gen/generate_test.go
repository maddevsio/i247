package main

import (
	"strings"
	"testing"
	"testing/fstest"
)

func TestDiscover(t *testing.T) {
	t.Parallel()
	files := fstest.MapFS{
		"internal/command/register.go": &fstest.MapFile{},
		"internal/local/register.go":   &fstest.MapFile{},
		"internal/model/model.go":      &fstest.MapFile{},
	}
	source, err := generate(files)
	if err != nil {
		t.Fatal(err)
	}
	for _, expected := range []string{"command.RegisterCommands(registry)", "slice1.RegisterCommands(registry)"} {
		if !strings.Contains(string(source), expected) {
			t.Fatalf("missing %s in %s", expected, source)
		}
	}
	if strings.Contains(string(source), "/model") {
		t.Fatal("non-registering package included")
	}
}

func TestDiscoverErrors(t *testing.T) {
	t.Parallel()
	for _, files := range []fstest.MapFS{
		{},
		{"internal/bad\"name/register.go": &fstest.MapFile{}},
	} {
		if _, err := generate(files); err == nil {
			t.Fatal("invalid registration tree accepted")
		}
	}
}
