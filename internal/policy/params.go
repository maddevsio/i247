package policy

import (
	"fmt"
	"math"
	"reflect"
	"slices"
	"time"
)

func resolveParams(unit Unit, override Override, config map[string]any) (map[string]any, error) {
	values := make(map[string]any, len(unit.Params))
	for name := range override.Params {
		if _, ok := unit.Params[name]; !ok {
			return nil, fmt.Errorf("%s.params.%s: unknown parameter", unit.ID, name)
		}
	}
	for name, definition := range unit.Params {
		value, supplied := override.Params[name]
		if definition.FromConfig != "" {
			if supplied || definition.Default != nil {
				return nil, fmt.Errorf("%s.params.%s: edit owning config field", unit.ID, name)
			}
			value = config[definition.FromConfig]
		} else if !supplied {
			value = definition.Default
		}
		if value == nil && !definition.Required {
			return nil, fmt.Errorf("%s.params.%s: optional parameter needs a default", unit.ID, name)
		}
		if err := validateValue(definition, value); err != nil {
			return nil, fmt.Errorf("%s.params.%s: %w", unit.ID, name, err)
		}
		values[name] = value
	}
	return values, nil
}

func validateValue(param Param, value any) error {
	valid := false
	switch param.Type {
	case "boolean":
		_, valid = value.(bool)
	case "string":
		_, valid = value.(string)
	case "duration":
		duration, ok := value.(time.Duration)
		valid = ok && duration >= 0
	case "integer", "number":
		valid = validNumber(param, value)
	case "enum":
		text, ok := value.(string)
		valid = ok && slices.Contains(param.Enum, text)
	case "list":
		return validateList(param, value)
	}
	if !valid {
		return fmt.Errorf("expected %s with declared bounds", param.Type)
	}
	return nil
}

func numeric(value any) (float64, bool) {
	switch number := value.(type) {
	case int:
		return float64(number), true
	case int64:
		return float64(number), true
	case float64:
		return number, true
	default:
		return 0, false
	}
}

func validNumber(param Param, value any) bool {
	number, ok := numeric(value)
	if !ok || math.IsNaN(number) || math.IsInf(number, 0) {
		return false
	}
	if param.Type == "integer" && math.Trunc(number) != number {
		return false
	}
	return (param.Min == nil || number >= *param.Min) && (param.Max == nil || number <= *param.Max)
}

func validateList(param Param, value any) error {
	list := reflect.ValueOf(value)
	if param.Items == nil || !list.IsValid() || list.Kind() != reflect.Slice {
		return fmt.Errorf("expected homogeneous list")
	}
	for index := 0; index < list.Len(); index++ {
		if err := validateValue(*param.Items, list.Index(index).Interface()); err != nil {
			return err
		}
	}
	return nil
}
