package configstore

import (
	_ "embed"
	"encoding/json"
	"fmt"
	"reflect"
	"slices"

	"github.com/maddevsio/i247/internal/fault"
)

// schemaJSON is a migration snapshot of src/config/config.ts input metadata.
// It preserves the owning field definitions, defaults and operational markers.
//
//go:embed schema.json
var schemaJSON []byte

type field map[string]any

func dictionary(value any) map[string]any { result, _ := value.(map[string]any); return result }
func array(value any) []any               { result, _ := value.([]any); return result }
func text(value any) string               { result, _ := value.(string); return result }
func number(value any) float64            { result, _ := value.(float64); return result }

func readSchema() (field, error) {
	var schema field
	if err := json.Unmarshal(schemaJSON, &schema); err != nil {
		return nil, fmt.Errorf("decode embedded config schema: %w", err)
	}
	return schema, nil
}

func problem(path, message string) error {
	return fault.Refusal{Reason: "Invalid config at " + path + ": " + message}
}

func parseField(schema field, value any, path string) (any, error) {
	if variants := append(array(schema["anyOf"]), array(schema["oneOf"])...); len(variants) > 0 {
		for _, variant := range variants {
			result, err := parseField(dictionary(variant), value, path)
			if err == nil {
				return result, nil
			}
		}
		return nil, problem(path, "no matching schema variant")
	}
	if constant, exists := schema["const"]; exists && !reflect.DeepEqual(constant, value) {
		return nil, problem(path, "unexpected constant")
	}
	if choices := array(schema["enum"]); len(choices) > 0 && !slices.ContainsFunc(choices, func(choice any) bool { return reflect.DeepEqual(choice, value) }) {
		return nil, problem(path, "value is not an allowed option")
	}
	return parseType(schema, value, path)
}

func parseType(schema field, value any, path string) (any, error) {
	kind := text(schema["type"])
	if kinds := array(schema["type"]); len(kinds) > 0 {
		if value == nil && slices.Contains(kinds, any("null")) {
			return value, nil
		}
		for _, candidate := range kinds {
			if candidate != "null" {
				kind = text(candidate)
			}
		}
	}
	switch kind {
	case "object":
		return parseObject(schema, value, path)
	case "array":
		return parseArray(schema, value, path)
	case "string":
		return parseString(schema, value, path)
	case "integer", "number":
		return parseNumber(schema, value, path, kind == "integer")
	case "boolean":
		if _, ok := value.(bool); !ok {
			return nil, problem(path, "expected boolean")
		}
	case "null":
		if value != nil {
			return nil, problem(path, "expected null")
		}
	}
	return value, nil
}
