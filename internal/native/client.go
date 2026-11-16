package native

import (
	"context"
	"encoding/json"
	"fmt"
	"time"

	"github.com/maddevsio/i247/internal/githubtransport"
)

// GraphQL is the platform's data-only, explicitly classified operation boundary.
type GraphQL interface {
	GraphQL(context.Context, string, map[string]any, bool) (json.RawMessage, error)
}

// Collector is the platform connection traversal contract specialized to a native DTO.
type Collector[T any] func(context.Context, func(context.Context, *string) (Connection[T], error)) ([]T, error)

// Client owns native queries and domain decisions. Every boundary is injected;
// platform adapters own execution, quotas, pagination and repository aliases.
type Client struct {
	API                 GraphQL
	References          Collector[Reference]
	Values              Collector[FieldValue]
	Priorities          Collector[PriorityIssue]
	Fields              Collector[CatalogField]
	Types               Collector[CatalogType]
	CanonicalRepository func(string) (string, error)
}

// NewClient wires the pinned platform adapters. Tests inject controlled boundaries.
func NewClient(api GraphQL) Client {
	return Client{API: api, References: githubtransport.Pages[Reference], Values: githubtransport.Pages[FieldValue], Priorities: githubtransport.Pages[PriorityIssue], Fields: githubtransport.Pages[CatalogField], Types: githubtransport.Pages[CatalogType], CanonicalRepository: githubtransport.CanonicalRepository}
}

func queryNative[T any](ctx context.Context, client Client, query string, variables map[string]any, mutation bool) (T, error) {
	var zero T
	raw, err := client.API.GraphQL(ctx, query, variables, mutation)
	if err != nil {
		return zero, fmt.Errorf("native GitHub operation: %w", err)
	}
	result, err := decodeNative[T](raw)
	if err != nil {
		return zero, err
	}
	if !mutation {
		if err := validateNativeCost(raw); err != nil {
			return zero, err
		}
	}
	return result, nil
}

func decodeNative[T any](raw json.RawMessage) (T, error) {
	var result T
	if err := json.Unmarshal(raw, &result); err != nil {
		return result, fmt.Errorf("decode native observation: %w", err)
	}
	return result, nil
}

func validateNativeCost(raw json.RawMessage) error {
	observation, err := decodeNative[struct {
		RateLimit *struct {
			Cost, Remaining *int
			ResetAt         *string
		}
	}](raw)
	if err != nil {
		return err
	}
	limit := observation.RateLimit
	if limit == nil || limit.Cost == nil || limit.Remaining == nil || limit.ResetAt == nil {
		return fmt.Errorf("native rate-limit observation unavailable")
	}
	if *limit.Cost < 0 || *limit.Remaining < 0 {
		return fmt.Errorf("native rate-limit observation invalid")
	}
	if _, err := time.Parse("2006-01-02T15:04:05.999999999Z", *limit.ResetAt); err != nil {
		return fmt.Errorf("native rate-limit reset invalid: %w", err)
	}
	return nil
}
