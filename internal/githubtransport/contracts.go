package githubtransport

import (
	"context"
	"encoding/json"

	"github.com/maddevsio/i247/internal/fault"
)

// RateLimit identifies REST or GraphQL quota/rate-limit responses. Adapters must
// return it directly or preserve it through Unwrap; it never authorizes a replay.
type RateLimit struct{ Cause error }

func (e RateLimit) Error() string { return "GitHub rate limit: " + e.Cause.Error() }

// Unwrap preserves the classified cause for callers' errors.Is/errors.As checks.
func (e RateLimit) Unwrap() error { return e.Cause }

// RateLimited is the structural transport contract consumed by publication.
func (e RateLimit) RateLimited() bool { return true }

// GraphQL submits one operation with explicitly classified mutation semantics.
// The pinned contract returns only data; response errors remain typed errors.
// The adapter is unavailable until its implementation batch passes conformance.
func (c Client) GraphQL(_ context.Context, _ string, _ map[string]any, _ bool) (json.RawMessage, error) {
	return nil, fault.Refusal{Reason: "GraphQL adapter not implemented"}
}

// PageInfo preserves null continuation cursors as incomplete observations.
type PageInfo struct {
	HasNextPage bool    `json:"hasNextPage"`
	EndCursor   *string `json:"endCursor"`
}

// Connection is the common GraphQL connection envelope, independent of domain DTOs.
type Connection[T any] struct {
	Nodes    []T      `json:"nodes"`
	PageInfo PageInfo `json:"pageInfo"`
}

// Pages traverses one connection using an injected observer. The implementation
// must refuse null/empty/repeated continuation cursors, returning no partial list.
func Pages[T any](_ context.Context, _ func(context.Context, *string) (Connection[T], error)) ([]T, error) {
	return nil, fault.Refusal{Reason: "GraphQL pagination adapter not implemented"}
}

// CanonicalRepository normalizes a GitHub slug/clone URL and the permanent own
// repository alias. Resource URLs must not be treated as repository identities.
func CanonicalRepository(_ string) (string, error) {
	return "", fault.Refusal{Reason: "repository identity adapter not implemented"}
}
