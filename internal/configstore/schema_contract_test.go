package configstore

import (
	"os"
	"strings"
	"testing"
)

func TestNativeSchemaAcceptsOwningExamples(t *testing.T) {
	root, err := os.OpenRoot("../..")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if err := root.Close(); err != nil {
			t.Error(err)
		}
	})
	for _, path := range []string{"examples/factory.yaml", "tests/fixtures/factory.yaml"} {
		source, err := root.ReadFile(path)
		if err != nil {
			t.Fatal(err)
		}
		if _, err := Parse(source, Location{Root: "/repo"}); err != nil {
			t.Fatalf("%s: %v", path, err)
		}
	}
}

func TestSchemaPrimitiveContracts(t *testing.T) {
	for _, test := range []struct {
		schema    field
		good, bad any
	}{
		{field{"type": "string", "minLength": float64(2), "maxLength": float64(4), "pattern": "^[a-z]+$"}, "abc", "123"},
		{field{"type": "integer", "minimum": float64(1), "maximum": float64(3)}, float64(2), float64(1.5)},
		{field{"type": "number", "exclusiveMinimum": float64(0)}, float64(1), float64(0)},
		{field{"type": "boolean"}, true, "true"},
		{field{"type": "array", "items": map[string]any{"type": "string"}, "minItems": float64(1)}, []any{"one"}, []any{}},
		{field{"type": "string", "enum": []any{"yes"}}, "yes", "no"},
		{field{"const": "fixed"}, "fixed", "different"},
		{field{"type": []any{"string", "null"}}, nil, float64(1)},
		{field{"anyOf": []any{map[string]any{"type": "string"}, map[string]any{"type": "boolean"}}}, false, float64(1)},
	} {
		if _, err := parseField(test.schema, test.good, "fixture"); err != nil {
			t.Fatal(err)
		}
		if _, err := parseField(test.schema, test.bad, "fixture"); err == nil {
			t.Fatalf("accepted %v", test.bad)
		}
	}
}

func TestPolicyInheritanceAndSemanticRefusals(t *testing.T) {
	source := minimalConfig + "policy: {ciWaitInitialMs: 20000}\n"
	document, err := Parse([]byte(source), Location{Root: "/repo"})
	if err != nil {
		t.Fatal(err)
	}
	project := dictionary(dictionary(document.Data["projects"])["example"])
	if dictionary(project["policy"])["ciWaitInitialMs"] != float64(20000) {
		t.Fatal("project lost root policy override")
	}
	for _, source := range []string{
		minimalConfig + "policy: {ciWaitInitialMs: 100000, ciWaitMaxMs: 60000}\n",
		minimalConfig + "policy: {taskReadyLabel: READY, taskWaitingLabel: ready}\n",
		strings.Replace(minimalConfig, "context: {}", "context: {}\n    priorities: [high, high]", 1),
		strings.Replace(minimalConfig, "context: {}", "context: {}\n    findingClasses: [race, race]", 1),
		strings.Replace(minimalConfig, "[github.update, config.operational]", "[github.update, github.update]", 1),
	} {
		if _, err := Parse([]byte(source), Location{Root: "/repo"}); err == nil {
			t.Fatal("invalid semantics accepted")
		}
	}
}
