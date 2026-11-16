package native

import (
	"context"
	"encoding/json"
	"fmt"
	"strconv"
	"strings"

	"github.com/maddevsio/i247/internal/fault"
)

func (client Client) issueNode(ctx context.Context, repository string, number int, selection string) (json.RawMessage, error) {
	if number <= 0 || number > 9007199254740991 {
		return nil, fault.Refusal{Reason: "Native issue number invalid"}
	}
	owner, name, err := repositoryParts(repository)
	if err != nil {
		return nil, err
	}
	query := "query($owner:String!,$name:String!){repository(owner:$owner,name:$name){issue(number:" + strconv.Itoa(number) + "){" + selection + "}} " + rateLimitSelection + "}"
	response, err := queryNative[struct{ Repository map[string]json.RawMessage }](ctx, client, query, map[string]any{"owner": owner, "name": name}, false)
	if err != nil {
		return nil, err
	}
	return response.Repository["issue"], nil
}

// ReadIssue obtains and completes all native hierarchy, dependency and field evidence.
func (client Client) ReadIssue(ctx context.Context, repository string, number int) (Issue, error) {
	return readIssueProjection(ctx, client, repository, number, IssueSelection, DecodeIssue, func(issue Issue) (Issue, error) {
		if err := client.AssertIdentity(repository, number, issue.Reference); err != nil {
			return Issue{}, err
		}
		return client.CompleteIssue(ctx, issue)
	})
}

// CompleteIssue follows initial snapshot continuations and rejects duplicate relations.
func (client Client) CompleteIssue(ctx context.Context, issue Issue) (Issue, error) {
	for _, relation := range []struct {
		key    string
		target *Connection[Reference]
	}{{"blockedBy", &issue.BlockedBy}, {"blocking", &issue.Blocking}, {"subIssues", &issue.SubIssues}} {
		complete, err := completeConnection(ctx, client, issue.ID, relation.key, referenceSelection, *relation.target, client.References, referenceShape)
		if err != nil {
			return Issue{}, err
		}
		*relation.target = complete
	}
	values, err := completeConnection(ctx, client, issue.ID, "issueFieldValues", ValueSelection, issue.IssueFieldValues, client.Values, fieldValueShape)
	if err != nil {
		return Issue{}, err
	}
	issue.IssueFieldValues = values
	for _, relation := range []Connection[Reference]{issue.BlockedBy, issue.Blocking, issue.SubIssues} {
		seen := map[string]bool{}
		for _, item := range relation.Nodes {
			if seen[item.ID] {
				return Issue{}, fault.Refusal{Reason: "Native relation collection duplicated; re-observe"}
			}
			seen[item.ID] = true
		}
	}
	return issue, nil
}

func completeConnection[T any](ctx context.Context, client Client, id, key, selection string, initial Connection[T], collect Collector[T], validate func(jsonValue) bool) (Connection[T], error) {
	nodes, err := collectContinuation(ctx, collect, initial, func(ctx context.Context, cursor string) (Connection[T], error) {
		query := "query($id:ID!,$cursor:String!){node(id:$id){... on Issue{" + key + "(first:5,after:$cursor){nodes{" + selection + "} " + pageSelection + "}}} " + rateLimitSelection + "}"
		response, err := queryNative[struct{ Node map[string]json.RawMessage }](ctx, client, query, map[string]any{"id": id, "cursor": cursor}, false)
		if err != nil {
			return Connection[T]{}, err
		}
		return decodeConnection[T](response.Node[key], validate)
	})
	if err != nil {
		return Connection[T]{}, err
	}
	if nodes == nil {
		nodes = []T{}
	}
	return Connection[T]{Nodes: nodes, PageInfo: PageInfo{HasNextPage: false, EndCursor: nil}}, nil
}

func repositoryParts(repository string) (string, string, error) {
	parts := strings.Split(repository, "/")
	if len(parts) != 2 || parts[0] == "" || parts[1] == "" {
		return "", "", fmt.Errorf("native repository must be owner/name")
	}
	return parts[0], parts[1], nil
}

func readIssueProjection[T any](ctx context.Context, client Client, repository string, number int, selection string, decode func(json.RawMessage) (T, error), complete func(T) (T, error)) (T, error) {
	raw, err := client.issueNode(ctx, repository, number, selection)
	if err != nil {
		var empty T
		return empty, err
	}
	value, err := decode(raw)
	if err != nil {
		var empty T
		return empty, err
	}
	return complete(value)
}

func collectContinuation[T any](ctx context.Context, collect Collector[T], initial Connection[T], fetch func(context.Context, string) (Connection[T], error)) ([]T, error) {
	return collect(ctx, func(ctx context.Context, cursor *string) (Connection[T], error) {
		if cursor == nil {
			return initial, nil
		}
		return fetch(ctx, *cursor)
	})
}
