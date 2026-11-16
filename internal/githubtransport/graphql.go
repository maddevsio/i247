package githubtransport

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"

	"github.com/maddevsio/i247/internal/fault"
)

type graphqlEnvelope struct {
	Data   json.RawMessage   `json:"data"`
	Errors []json.RawMessage `json:"errors"`
}

// GraphQL submits one explicitly classified operation and returns its data object.
// The operation is never replayed after an uncertain response, including mutations.
func (c Client) GraphQL(ctx context.Context, query string, variables map[string]any, mutation bool) (json.RawMessage, error) {
	payload, err := json.Marshal(struct {
		Query     string         `json:"query"`
		Variables map[string]any `json:"variables"`
	}{Query: query, Variables: variables})
	if err != nil {
		return nil, fmt.Errorf("encode GraphQL variables: %w", err)
	}
	raw, err := c.Execute(ctx, Request{Args: []string{"api", "graphql", "--include", "--method", "POST", "--input", "-"}, Input: payload, Mutation: mutation})
	if err != nil {
		return nil, err
	}
	var envelope graphqlEnvelope
	if err := json.Unmarshal(responseBody(raw), &envelope); err != nil {
		return nil, fault.Refusal{Reason: "GitHub GraphQL response invalid; charged cost unknown"}
	}
	if len(envelope.Errors) > 0 {
		cause := fmt.Errorf("GitHub GraphQL request failed; retry the same command")
		if mutation {
			return nil, fault.UnknownEffect{Cause: cause}
		}
		return nil, cause
	}
	if len(envelope.Data) == 0 || bytes.Equal(envelope.Data, []byte("null")) {
		return nil, fault.Refusal{Reason: "GitHub GraphQL response missing data"}
	}
	return envelope.Data, nil
}

func responseBody(raw []byte) []byte {
	_, body := responseParts(raw)
	return body
}
