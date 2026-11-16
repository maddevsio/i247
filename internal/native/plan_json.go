package native

import (
	"encoding/json"
	"fmt"
	"slices"
	"strconv"
)

func planJSON(plan Plan) jsonValue {
	keys := []string{"version", "repository", "revision", "configDigest", "catalogDigest"}
	atoms := []any{json.Number(strconv.Itoa(plan.Version)), plan.Repository, plan.Revision, plan.ConfigDigest, plan.CatalogDigest}
	value := jsonValue{delimiter: '{'}
	for index, key := range keys {
		value.object = append(value.object, jsonMember{key: key, value: jsonValue{atom: atoms[index]}})
	}
	operations := jsonValue{delimiter: '['}
	for _, operation := range plan.Operations {
		operations.array = append(operations.array, operationJSON(operation))
	}
	value.object = append(value.object, jsonMember{key: "operations", value: operations}, jsonMember{key: "targets", value: targetsJSON(plan)})
	return value
}

func operationJSON(operation Operation) jsonValue {
	value := jsonValue{delimiter: '{'}
	keys := []string{"kind", "issue", "from", "to"}
	atoms := []any{operation.Kind, operation.Issue, nullableString(operation.From), nullableString(operation.To)}
	for index, key := range keys {
		value.object = append(value.object, jsonMember{key: key, value: jsonValue{atom: atoms[index]}})
	}
	if operation.Field != "" {
		value.object = append(value.object, jsonMember{key: "field", value: jsonValue{atom: operation.Field}})
	}
	return value
}

func targetsJSON(plan Plan) jsonValue {
	keys := append([]string{}, plan.TargetOrder...)
	var remaining []string
	for key := range plan.Targets {
		if !slices.Contains(keys, key) {
			remaining = append(remaining, key)
		}
	}
	slices.Sort(remaining)
	keys = append(keys, remaining...)
	value := jsonValue{delimiter: '{'}
	for _, key := range keys {
		target := plan.Targets[key]
		item := jsonValue{delimiter: '{', object: []jsonMember{{key: "repository", value: jsonValue{atom: target.Repository}}, {key: "number", value: jsonValue{atom: json.Number(strconv.Itoa(target.Number))}}}}
		value.object = append(value.object, jsonMember{key: key, value: item})
	}
	return value
}

func nullableString(value *string) any {
	if value == nil {
		return nil
	}
	return *value
}

func jsonProperty(value jsonValue, key string) (jsonValue, bool) {
	for _, member := range value.object {
		if member.key == key {
			return member.value, true
		}
	}
	return jsonValue{}, false
}

func decodePlan(value jsonValue) (Plan, error) {
	if err := validatePlanJSON(value); err != nil {
		return Plan{}, err
	}
	var plan Plan
	if err := json.Unmarshal(appendDomainJSON(value), &plan); err != nil {
		return Plan{}, fmt.Errorf("decode native plan: %w", err)
	}
	targets, _ := jsonProperty(value, "targets")
	for _, member := range targets.object {
		plan.TargetOrder = append(plan.TargetOrder, member.key)
	}
	if err := ValidatePlan(plan); err != nil {
		return Plan{}, err
	}
	return plan, nil
}
