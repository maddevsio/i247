package native

import (
	"context"
	"encoding/json"

	"github.com/maddevsio/i247/internal/fault"
)

// ReadPriorities reads only fields needed by CI/delivery policy consumers.
func (client Client) ReadPriorities(ctx context.Context, repository string) ([]PriorityIssue, error) {
	owner, name, err := repositoryParts(repository)
	if err != nil {
		return nil, err
	}
	issues, err := client.Priorities(ctx, func(ctx context.Context, cursor *string) (Connection[PriorityIssue], error) {
		declaration, continuation := "", ""
		variables := map[string]any{"owner": owner, "name": name}
		if cursor != nil {
			declaration = ",$cursor:String!"
			continuation = ",after:$cursor"
			variables["cursor"] = *cursor
		}
		query := "query($owner:String!,$name:String!" + declaration + "){repository(owner:$owner,name:$name){issues(first:10,states:OPEN" + continuation + "){nodes{" + prioritySelection + "} pageInfo{hasNextPage endCursor}}} " + rateLimitSelection + "}"
		response, err := queryNative[struct{ Repository map[string]json.RawMessage }](ctx, client, query, variables, false)
		if err != nil {
			return Connection[PriorityIssue]{}, err
		}
		return decodeConnection[PriorityIssue](response.Repository["issues"], priorityShape)
	})
	if err != nil {
		return nil, err
	}
	result := make([]PriorityIssue, 0, len(issues))
	seen := map[string]bool{}
	for _, issue := range issues {
		if seen[issue.ID] || issue.State != "OPEN" {
			return nil, fault.Refusal{Reason: "Native priority inventory changed or duplicated; re-observe"}
		}
		seen[issue.ID] = true
		complete, err := client.completePriority(ctx, repository, issue.Number, issue)
		if err != nil {
			return nil, err
		}
		result = append(result, complete)
	}
	return result, nil
}

// ReadPriorityIssue preserves closed-issue observations for exact candidate checks.
func (client Client) ReadPriorityIssue(ctx context.Context, repository string, number int) (PriorityIssue, error) {
	raw, err := client.issueNode(ctx, repository, number, prioritySelection)
	if err != nil {
		return PriorityIssue{}, err
	}
	issue, err := DecodePriorityIssue(raw)
	if err != nil {
		return PriorityIssue{}, err
	}
	return client.completePriority(ctx, repository, number, issue)
}

func (client Client) completePriority(ctx context.Context, repository string, number int, issue PriorityIssue) (PriorityIssue, error) {
	if err := client.AssertIdentity(repository, number, issue.Reference); err != nil {
		return PriorityIssue{}, err
	}
	values, err := completeConnection(ctx, client, issue.ID, "issueFieldValues", ValueSelection, issue.IssueFieldValues, client.Values, fieldValueShape)
	if err != nil {
		return PriorityIssue{}, err
	}
	issue.IssueFieldValues = values
	return issue, nil
}
