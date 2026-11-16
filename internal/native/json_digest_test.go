package native

import (
	"encoding/json"
	"os"
	"testing"
)

func TestJSONDigestTypeScriptGolden(t *testing.T) {
	data, err := os.ReadFile("testdata/json-digest.json")
	if err != nil {
		t.Fatal(err)
	}
	var golden struct{ Input, Normalized, Digest string }
	if err := json.Unmarshal(data, &golden); err != nil {
		t.Fatal(err)
	}
	value, err := parseDomainJSON([]byte(golden.Input))
	if err != nil {
		t.Fatal(err)
	}
	if got := string(appendDomainJSON(value)); got != golden.Normalized {
		t.Fatalf("normalization: got %s want %s", got, golden.Normalized)
	}
	got, err := JSONDigest(json.RawMessage(golden.Input))
	if err != nil || got != golden.Digest {
		t.Fatalf("digest: %s %v", got, err)
	}
	for _, input := range []string{`{}`, `[]`, `true`, `false`, `null`, `"plain"`, `1e-100`} {
		if _, err := JSONDigest(json.RawMessage(input)); err != nil {
			t.Fatalf("valid JSON %s: %v", input, err)
		}
	}
}

func TestJSONDigestInvalidObservations(t *testing.T) {
	for _, input := range []string{``, `{,`, `{"key":`, `[`, `{"key":1`, `1 2`, `{"key":[]`, `[true,`, `{"key":1]`} {
		if _, err := JSONDigest(json.RawMessage(input)); err == nil {
			t.Fatalf("invalid JSON accepted: %s", input)
		}
	}
}
