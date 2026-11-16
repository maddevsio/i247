package native

import (
	"encoding/json"
	"fmt"
	"net/url"
)

// DecodeIssue validates a native issue projection from a composed GraphQL snapshot.
func DecodeIssue(raw json.RawMessage) (Issue, error) {
	value, err := validatedPriority(raw, "native issue observation invalid")
	if err != nil {
		return Issue{}, err
	}
	parent, parentPresent := jsonProperty(value, "parent")
	kind, typePresent := jsonProperty(value, "issueType")
	if !parentPresent || !typePresent || !nullableShape(parent, referenceShape) || !nullableShape(kind, namedShape) {
		return Issue{}, fmt.Errorf("native hierarchy/type observation unavailable")
	}
	for _, key := range []string{"blockedBy", "blocking", "subIssues"} {
		relation, _ := jsonProperty(value, key)
		if !connectionShape(relation, referenceShape) {
			return Issue{}, fmt.Errorf("native relation observation unavailable")
		}
	}
	return decodeNative[Issue](raw)
}

// DecodePriorityIssue validates the narrow projection without unrelated collections.
func DecodePriorityIssue(raw json.RawMessage) (PriorityIssue, error) {
	if _, err := validatedPriority(raw, "native priority observation invalid"); err != nil {
		return PriorityIssue{}, err
	}
	return decodeNative[PriorityIssue](raw)
}

func validatedPriority(raw json.RawMessage, reason string) (jsonValue, error) {
	value, err := parseDomainJSON(raw)
	if err != nil {
		return jsonValue{}, err
	}
	if !priorityShape(value) {
		return jsonValue{}, fmt.Errorf("%s", reason)
	}
	return value, nil
}

func priorityShape(value jsonValue) bool {
	if !referenceShape(value) {
		return false
	}
	fields, _ := jsonProperty(value, "issueFieldValues")
	return connectionShape(fields, fieldValueShape)
}

func referenceShape(value jsonValue) bool {
	if !stringProperties(value, "id", "url", "state") {
		return false
	}
	id, _ := jsonProperty(value, "id")
	number, _ := jsonProperty(value, "number")
	state, _ := jsonProperty(value, "state")
	address, _ := jsonProperty(value, "url")
	numeric, ok := number.atom.(json.Number)
	if !ok || id.atom == "" || (state.atom != "OPEN" && state.atom != "CLOSED") {
		return false
	}
	positive, err := numeric.Float64()
	if err != nil || positive <= 0 {
		return false
	}
	parsed, err := url.ParseRequestURI(address.atom.(string))
	return err == nil && parsed.Scheme != ""
}

func namedShape(value jsonValue) bool {
	if !stringProperties(value, "id", "name") {
		return false
	}
	id, _ := jsonProperty(value, "id")
	name, _ := jsonProperty(value, "name")
	return id.atom != "" && name.atom != ""
}

func nullableShape(value jsonValue, validate func(jsonValue) bool) bool {
	if value.delimiter == 0 && value.atom == nil {
		return true
	}
	return validate(value)
}

func connectionShape(value jsonValue, validate func(jsonValue) bool) bool {
	nodes, _ := jsonProperty(value, "nodes")
	page, _ := jsonProperty(value, "pageInfo")
	next, present := jsonProperty(page, "hasNextPage")
	if nodes.delimiter != '[' || !present {
		return false
	}
	if _, ok := next.atom.(bool); !ok {
		return false
	}
	if cursor, exists := jsonProperty(page, "endCursor"); exists && !nullableJSONText(cursor) {
		return false
	}
	for _, node := range nodes.array {
		if !validate(node) {
			return false
		}
	}
	return true
}

func fieldValueShape(value jsonValue) bool {
	if !stringProperties(value, "__typename") {
		return false
	}
	kind, _ := jsonProperty(value, "__typename")
	field, present := jsonProperty(value, "field")
	if (present && !namedShape(field)) || (kind.atom == "IssueFieldSingleSelectValue" && !present) {
		return false
	}
	if option, exists := jsonProperty(value, "optionId"); exists && !nullableJSONText(option) {
		return false
	}
	if text, exists := jsonProperty(value, "value"); exists {
		if _, ok := text.atom.(string); !ok {
			return false
		}
	}
	return true
}

func decodeConnection[T any](raw json.RawMessage, validate func(jsonValue) bool) (Connection[T], error) {
	value, err := parseDomainJSON(raw)
	if err != nil {
		return Connection[T]{}, err
	}
	if !connectionShape(value, validate) {
		return Connection[T]{}, fmt.Errorf("native connection observation invalid")
	}
	return decodeNative[Connection[T]](raw)
}
