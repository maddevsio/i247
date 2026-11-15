package configstore

import (
	"fmt"
	"math"
	"regexp"
	"unicode/utf16"
)

func parseObject(schema field, value any, path string) (any, error) {
	input, ok := value.(map[string]any)
	if !ok {
		return nil, problem(path, "expected object")
	}
	result := make(map[string]any, len(input))
	properties := dictionary(schema["properties"])
	for key, child := range properties {
		item, exists := input[key]
		definition := dictionary(child)
		if !exists {
			item, exists = definition["default"]
		}
		if !exists {
			continue
		}
		parsed, err := parseField(definition, item, path+"."+key)
		if err != nil {
			return nil, err
		}
		result[key] = parsed
	}
	for key, item := range input {
		if _, declared := properties[key]; declared {
			continue
		}
		parsed, err := parseAdditional(schema, key, item, path)
		if err != nil {
			return nil, err
		}
		result[key] = parsed
	}
	for _, required := range array(schema["required"]) {
		if _, exists := result[text(required)]; !exists {
			return nil, problem(path+"."+text(required), "required field missing")
		}
	}
	return result, nil
}

func parseAdditional(schema field, key string, value any, path string) (any, error) {
	if schema["additionalProperties"] == false {
		return nil, problem(path+"."+key, "unknown field")
	}
	if names := dictionary(schema["propertyNames"]); names != nil {
		if _, err := parseField(names, key, path); err != nil {
			return nil, err
		}
	}
	if definition := dictionary(schema["additionalProperties"]); definition != nil {
		return parseField(definition, value, path+"."+key)
	}
	return value, nil
}

func parseArray(schema field, value any, path string) (any, error) {
	input, ok := value.([]any)
	if !ok {
		return nil, problem(path, "expected array")
	}
	if !within(float64(len(input)), schema, "minItems", "maxItems") {
		return nil, problem(path, "array length out of bounds")
	}
	result := make([]any, len(input))
	for index, item := range input {
		parsed, err := parseField(dictionary(schema["items"]), item, fmt.Sprintf("%s[%d]", path, index))
		if err != nil {
			return nil, err
		}
		result[index] = parsed
	}
	return result, nil
}

func within(value float64, schema field, minimum, maximum string) bool {
	if limit, exists := schema[minimum]; exists && value < number(limit) {
		return false
	}
	if limit, exists := schema[maximum]; exists && value > number(limit) {
		return false
	}
	return true
}

func parseString(schema field, value any, path string) (any, error) {
	input, ok := value.(string)
	if !ok {
		return nil, problem(path, "expected string")
	}
	if !within(float64(len(utf16.Encode([]rune(input)))), schema, "minLength", "maxLength") {
		return nil, problem(path, "string length out of bounds")
	}
	if pattern := text(schema["pattern"]); pattern != "" {
		compiled, err := regexp.Compile(pattern)
		if err != nil {
			return nil, fmt.Errorf("config schema pattern: %w", err)
		}
		if !compiled.MatchString(input) {
			return nil, problem(path, "string does not match required pattern")
		}
	}
	return input, nil
}

func parseNumber(schema field, value any, path string, integer bool) (any, error) {
	input, ok := value.(float64)
	if !ok || math.IsNaN(input) || math.IsInf(input, 0) {
		return nil, problem(path, "expected finite number")
	}
	if integer && math.Trunc(input) != input {
		return nil, problem(path, "expected integer")
	}
	if !within(input, schema, "minimum", "maximum") {
		return nil, problem(path, "number out of bounds")
	}
	if limit, exists := schema["exclusiveMinimum"]; exists && input <= number(limit) {
		return nil, problem(path, "number must exceed minimum")
	}
	return input, nil
}
