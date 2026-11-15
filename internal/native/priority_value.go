package native

import "github.com/maddevsio/i247/internal/fault"

// Priority reads an unambiguous native value, optionally checking field identity.
func Priority(issue PriorityIssue, fieldID string) (Optional[string], error) {
	var values []FieldValue
	for _, value := range issue.IssueFieldValues.Nodes {
		if value.Field == nil {
			continue
		}
		isPriority := value.Field.Name == "Priority"
		if fieldID != "" && (isPriority && value.Field.ID != fieldID || value.Field.ID == fieldID && !isPriority) {
			return Optional[string]{}, fault.Refusal{Reason: "Native Priority field identity mismatch"}
		}
		if isPriority {
			values = append(values, value)
		}
	}
	if len(values) > 1 {
		return Optional[string]{}, fault.Refusal{Reason: "Native Priority value is ambiguous or invalid"}
	}
	if len(values) == 0 {
		return Optional[string]{}, nil
	}
	value := values[0]
	if !validPriorityValue(value) {
		return Optional[string]{}, fault.Refusal{Reason: "Native Priority value is ambiguous or invalid"}
	}
	result := *value.Value
	return Optional[string]{Value: result, Present: true}, nil
}

// Option resolves one native Priority option; definitions are never repaired here.
func Option(catalog Catalog, name string) (string, error) {
	return uniqueDefinition(catalog.Field.Options, name, "Priority option")
}

// IssueType resolves one enabled organization issue type.
func IssueType(catalog Catalog, name string) (string, error) {
	return uniqueDefinition(catalog.Types, name, "issue type")
}

func uniqueDefinition(items []Named, name, kind string) (string, error) {
	var matches []string
	for _, item := range items {
		if item.Name == name {
			matches = append(matches, item.ID)
		}
	}
	if len(matches) != 1 {
		return "", fault.Refusal{Reason: "Native " + kind + " " + name + " missing or ambiguous; ask the organization admin"}
	}
	return matches[0], nil
}

func validPriorityValue(value FieldValue) bool {
	return value.Typename == "IssueFieldSingleSelectValue" && value.OptionID != nil && *value.OptionID != "" && value.Value != nil && *value.Value != ""
}
