package native

import (
	"slices"

	"github.com/maddevsio/i247/internal/fault"
)

// PlanNative computes a deterministic delta; omitted intent properties preserve values.
func PlanNative(issue Issue, intent Intent, catalog Catalog) ([]Operation, error) {
	operations, err := scalarDelta(issue, intent, catalog)
	if err != nil {
		return nil, err
	}
	parent, err := parentDelta(issue, intent.Parent)
	if err != nil {
		return nil, err
	}
	operations = append(operations, parent...)
	for _, relation := range []struct {
		desired *[]Reference
		inverse bool
	}{{intent.BlockedBy, false}, {intent.Blocking, true}} {
		if relation.desired == nil {
			continue
		}
		edges, err := edgeDelta(issue, *relation.desired, relation.inverse)
		if err != nil {
			return nil, err
		}
		operations = append(operations, edges...)
	}
	slices.SortStableFunc(operations, func(a, b Operation) int { return operationPhase(a) - operationPhase(b) })
	return operations, nil
}

func operationPhase(operation Operation) int {
	if (operation.Kind == "parent" || operation.Kind == "dependency") && operation.To == nil {
		return 0
	}
	switch operation.Kind {
	case "parent":
		return 1
	case "dependency":
		return 2
	default:
		return 3
	}
}

func scalarDelta(issue Issue, intent Intent, catalog Catalog) ([]Operation, error) {
	if intent.Priority.Set {
		if _, err := Priority(issue.PriorityIssue, catalog.Field.ID); err != nil {
			return nil, err
		}
	}
	var currentType *string
	if issue.IssueType != nil {
		currentType = stringValue(issue.IssueType.ID)
	}
	changes := []struct {
		intent    Change[string]
		operation Operation
		resolve   func(string) (string, error)
	}{
		{intent.Priority, Operation{Kind: "priority", Issue: issue.ID, Field: catalog.Field.ID, From: optionalPointer(fieldOption(issue.PriorityIssue, catalog.Field.ID))}, func(name string) (string, error) { return Option(catalog, name) }},
		{intent.Type, Operation{Kind: "type", Issue: issue.ID, From: currentType}, func(name string) (string, error) { return IssueType(catalog, name) }},
	}
	operations := []Operation{}
	for _, change := range changes {
		if !change.intent.Set {
			continue
		}
		selected, err := selectedDefinition(change.intent.Value, change.resolve)
		if err != nil {
			return nil, err
		}
		operation := change.operation
		operation.To = optionalPointer(selected)
		if !sameValue(operation.From, operation.To) {
			operations = append(operations, operation)
		}
	}
	return operations, nil
}

func selectedDefinition(name *string, resolve func(string) (string, error)) (Optional[string], error) {
	if name == nil {
		return Optional[string]{}, nil
	}
	id, err := resolve(*name)
	if err != nil {
		return Optional[string]{}, err
	}
	return Optional[string]{Value: id, Present: true}, nil
}

func parentDelta(issue Issue, change Change[Reference]) ([]Operation, error) {
	operations := []Operation{}
	if !change.Set {
		return operations, nil
	}
	if change.Value != nil && change.Value.ID == issue.ID {
		return nil, fault.Refusal{Reason: "An issue cannot parent itself"}
	}
	var current, target *string
	if issue.Parent != nil {
		current = stringValue(issue.Parent.ID)
	}
	if change.Value != nil {
		target = stringValue(change.Value.ID)
	}
	if sameValue(current, target) {
		return operations, nil
	}
	if current != nil {
		operations = append(operations, Operation{Kind: "parent", Issue: issue.ID, From: current})
	}
	if target != nil {
		operations = append(operations, Operation{Kind: "parent", Issue: issue.ID, To: target})
	}
	return operations, nil
}

func sameValue(a, b *string) bool {
	if a == nil || b == nil {
		return a == b
	}
	return *a == *b
}

func stringValue(value string) *string { return &value }

func optionalPointer(value Optional[string]) *string {
	if !value.Present {
		return nil
	}
	return stringValue(value.Value)
}
