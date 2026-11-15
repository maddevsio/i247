package native

import "github.com/maddevsio/i247/internal/fault"

func edgeDelta(issue Issue, desired []Reference, inverse bool) ([]Operation, error) {
	ids := make(map[string]bool, len(desired))
	for _, value := range desired {
		if value.ID == issue.ID || ids[value.ID] {
			return nil, fault.Refusal{Reason: "Self or duplicate issue dependency"}
		}
		ids[value.ID] = true
	}
	current := issue.BlockedBy.Nodes
	if inverse {
		current = issue.Blocking.Nodes
	}
	existing := make(map[string]bool, len(current))
	operations := []Operation{}
	for _, value := range current {
		existing[value.ID] = true
		if !ids[value.ID] {
			operations = append(operations, dependencyDelta(issue.ID, value.ID, inverse, false))
		}
	}
	for _, value := range desired {
		if !existing[value.ID] {
			operations = append(operations, dependencyDelta(issue.ID, value.ID, inverse, true))
		}
	}
	return operations, nil
}

func dependencyDelta(issue, id string, inverse, add bool) Operation {
	operation := Operation{Kind: "dependency", Issue: issue}
	target := id
	if inverse {
		operation.Issue = id
		target = issue
	}
	if add {
		operation.To = stringValue(target)
	} else {
		operation.From = stringValue(target)
	}
	return operation
}

// RequireCatalogPlan constrains writes to the selected native field and enabled types.
func RequireCatalogPlan(operations []Operation, catalog Catalog) error {
	for _, operation := range operations {
		if operation.Kind == "priority" && (operation.Field != catalog.Field.ID || operation.To != nil && !containsDefinition(catalog.Field.Options, *operation.To)) {
			return fault.Refusal{Reason: "Native mutation outside the configured Priority field/options"}
		}
		if operation.Kind == "type" && operation.To != nil && !containsDefinition(catalog.Types, *operation.To) {
			return fault.Refusal{Reason: "Native mutation uses an unavailable issue type"}
		}
	}
	return nil
}

func containsDefinition(items []Named, id string) bool {
	for _, item := range items {
		if item.ID == id {
			return true
		}
	}
	return false
}

// PlanTarget resolves the approved plan binding, never a newly inferred target.
func PlanTarget(plan Plan, issue string) (Target, error) {
	target, exists := plan.Targets[issue]
	if !exists {
		return Target{}, fault.Refusal{Reason: "Native operation target missing from approved plan"}
	}
	return target, nil
}
