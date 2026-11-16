package githubtransport

import (
	"context"
	"fmt"

	"github.com/maddevsio/i247/internal/fault"
)

// Pages traverses a connection through an injected page observer. Null, empty and
// repeated continuation cursors refuse; failed observations return no partial list.
func Pages[T any](ctx context.Context, observe func(context.Context, *string) (Connection[T], error)) ([]T, error) {
	nodes := make([]T, 0)
	seen := make(map[string]bool)
	var cursor *string
	for {
		if err := ctx.Err(); err != nil {
			return nil, fmt.Errorf("GraphQL pagination cancelled: %w", err)
		}
		page, err := observe(ctx, cursor)
		if err != nil {
			return nil, fmt.Errorf("observe GraphQL page: %w", err)
		}
		nodes = append(nodes, page.Nodes...)
		if !page.PageInfo.HasNextPage {
			return nodes, nil
		}
		next := page.PageInfo.EndCursor
		if next == nil || *next == "" || seen[*next] {
			return nil, fault.Refusal{Reason: "GraphQL pagination stalled; retry observation"}
		}
		value := *next
		seen[value] = true
		cursor = &value
	}
}
