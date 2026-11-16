package native

import "github.com/maddevsio/i247/internal/fault"

// OperationState observes completed effects before admitting an explicit retry.
func OperationState(issue Issue, operation Operation) (string, error) {
	current, err := operationValue(issue, operation)
	if err != nil {
		return "", err
	}
	return nativeOperationState(current, operation)
}

func nativeOperationState(current Optional[string], operation Operation) (string, error) {
	if sameValue(optionalPointer(current), operation.To) {
		return "done", nil
	}
	if operation.Kind != "dependency" && !sameValue(optionalPointer(current), operation.From) {
		return "", fault.Refusal{Reason: "Native metadata changed since planning; reconcile before retry"}
	}
	return "pending", nil
}

func operationValue(issue Issue, operation Operation) (Optional[string], error) {
	if issue.ID != operation.Issue {
		return Optional[string]{}, fault.Refusal{Reason: "Native operation issue identity mismatch"}
	}
	switch operation.Kind {
	case "dependency":
		edge := operation.To
		if edge == nil {
			edge = operation.From
		}
		for _, item := range issue.BlockedBy.Nodes {
			if edge != nil && item.ID == *edge {
				return Optional[string]{Value: item.ID, Present: true}, nil
			}
		}
	case "parent":
		if issue.Parent != nil {
			return Optional[string]{Value: issue.Parent.ID, Present: true}, nil
		}
	case "type":
		if issue.IssueType != nil {
			return Optional[string]{Value: issue.IssueType.ID, Present: true}, nil
		}
	default:
		return fieldOption(issue.PriorityIssue, operation.Field), nil
	}
	return Optional[string]{}, nil
}

func fieldOption(issue PriorityIssue, fieldID string) Optional[string] {
	for _, item := range issue.IssueFieldValues.Nodes {
		if item.Field == nil || item.Field.ID != fieldID {
			continue
		}
		if item.OptionID == nil {
			return Optional[string]{}
		}
		return Optional[string]{Value: *item.OptionID, Present: true}
	}
	return Optional[string]{}
}
