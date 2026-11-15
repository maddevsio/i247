package configstore

import (
	"os"
	"strings"
	"testing"
)

func TestReferenceMatchesTypeScriptGolden(t *testing.T) {
	expected, err := os.ReadFile("testdata/reference.txt")
	if err != nil {
		t.Fatal(err)
	}
	actual, err := Reference("text")
	if err != nil {
		t.Fatal(err)
	}
	if actual != string(expected) {
		got, want := strings.Split(actual, "\n"), strings.Split(string(expected), "\n")
		for i := 0; i < len(got) && i < len(want); i++ {
			if got[i] != want[i] {
				t.Fatalf("line %d\ngot  %s\nwant %s", i+1, got[i], want[i])
			}
		}
		t.Fatalf("reference line count: got %d want %d", len(got), len(want))
	}
	markdown, err := Reference("markdown")
	if err != nil || !strings.Contains(markdown, "| Key | Type | Default | Operational | Description |") {
		t.Fatalf("%q %v", markdown, err)
	}
}

func TestReferenceHandlerNeedsNoConfiguration(t *testing.T) {
	output, err := invoke(t, Environment{}, []string{"reference", "--format", "text"}, "")
	if err != nil || !strings.HasPrefix(output, "Example: examples/factory.yaml\n") {
		t.Fatalf("%q %v", output, err)
	}
}
