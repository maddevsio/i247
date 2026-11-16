package native

import (
	"encoding/json"
	"regexp"
	"slices"

	"github.com/maddevsio/i247/internal/fault"
)

var planRevision = regexp.MustCompile(`^[a-f0-9]{40}$`)

// ValidatePlan enforces the native persisted-plan schema before any filesystem effect.
func ValidatePlan(plan Plan) error {
	if plan.Version != 1 || !planRevision.MatchString(plan.Revision) || plan.Operations == nil || plan.Targets == nil {
		return fault.Refusal{Reason: "Invalid native plan"}
	}
	for _, operation := range plan.Operations {
		if !validOperation(operation) {
			return fault.Refusal{Reason: "Invalid native operation"}
		}
	}
	for _, target := range plan.Targets {
		if target.Number <= 0 {
			return fault.Refusal{Reason: "Invalid native plan target"}
		}
	}
	seen := map[string]bool{}
	for _, key := range plan.TargetOrder {
		if _, exists := plan.Targets[key]; !exists || seen[key] {
			return fault.Refusal{Reason: "Invalid native plan target order"}
		}
		seen[key] = true
	}
	return nil
}

func validatePlanJSON(value jsonValue) error {
	if !stringProperties(value, "repository", "revision", "configDigest", "catalogDigest") {
		return invalidPlanShape()
	}
	version, _ := jsonProperty(value, "version")
	if _, ok := version.atom.(json.Number); !ok {
		return invalidPlanShape()
	}
	operations, _ := jsonProperty(value, "operations")
	targets, _ := jsonProperty(value, "targets")
	if operations.delimiter != '[' || targets.delimiter != '{' {
		return invalidPlanShape()
	}
	if err := validateOperationJSON(operations.array); err != nil {
		return err
	}
	for _, target := range targets.object {
		if !stringProperties(target.value, "repository") {
			return invalidPlanShape()
		}
		number, _ := jsonProperty(target.value, "number")
		if _, ok := number.atom.(json.Number); !ok {
			return invalidPlanShape()
		}
	}
	return nil
}

func stringProperties(value jsonValue, keys ...string) bool {
	for _, key := range keys {
		item, exists := jsonProperty(value, key)
		if _, ok := item.atom.(string); !exists || !ok {
			return false
		}
	}
	return true
}

func nullableJSONText(value jsonValue) bool {
	if value.delimiter != 0 {
		return false
	}
	if value.atom == nil {
		return true
	}
	_, ok := value.atom.(string)
	return ok
}

func invalidPlanShape() error { return fault.Refusal{Reason: "Invalid native plan JSON"} }

func validOperation(operation Operation) bool {
	relation := operation.Kind == "parent" || operation.Kind == "dependency"
	return slices.Contains([]string{"priority", "type", "parent", "dependency"}, operation.Kind) && !sameValue(operation.From, operation.To) && (!relation || (operation.From == nil) != (operation.To == nil)) && (operation.Kind != "priority" || operation.Field != "")
}

func validateOperationJSON(operations []jsonValue) error {
	for _, operation := range operations {
		if !stringProperties(operation, "kind", "issue") {
			return invalidPlanShape()
		}
		for _, key := range []string{"from", "to"} {
			atom, exists := jsonProperty(operation, key)
			if !exists || !nullableJSONText(atom) {
				return invalidPlanShape()
			}
		}
		if field, exists := jsonProperty(operation, "field"); exists {
			if _, ok := field.atom.(string); !ok {
				return invalidPlanShape()
			}
		}
	}
	return nil
}
