package githubtransport

// RateLimit identifies REST or GraphQL quota/rate-limit responses. Adapters must
// return it directly or preserve it through Unwrap; it never authorizes a replay.
type RateLimit struct{ Cause error }

func (e RateLimit) Error() string { return "GitHub rate limit: " + e.Cause.Error() }

// Unwrap preserves the classified cause for callers' errors.Is/errors.As checks.
func (e RateLimit) Unwrap() error { return e.Cause }

// RateLimited is the structural transport contract consumed by publication.
func (e RateLimit) RateLimited() bool { return true }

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
