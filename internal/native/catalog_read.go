package native

import (
	"context"
	"encoding/json"
	"fmt"

	"github.com/maddevsio/i247/internal/fault"
)

// CatalogField retains optional fields on non-single-select organization definitions.
type CatalogField struct {
	Typename string  `json:"__typename"`
	ID       string  `json:"id,omitempty"`
	Name     string  `json:"name,omitempty"`
	Options  []Named `json:"options,omitempty"`
}

// CatalogType retains enabled-state evidence before the public catalog is filtered.
type CatalogType struct {
	Named
	IsEnabled bool `json:"isEnabled"`
}

// ReadCatalog reuses a composed snapshot when supplied, otherwise observes definitions.
func (client Client) ReadCatalog(ctx context.Context, repository string, observed json.RawMessage) (Catalog, error) {
	owner, _, err := repositoryParts(repository)
	if err != nil {
		return Catalog{}, err
	}
	if observed == nil {
		query := "query($owner:String!){" + CatalogSelection + " " + rateLimitSelection + "}"
		observed, err = client.API.GraphQL(ctx, query, map[string]any{"owner": owner}, false)
		if err != nil {
			return Catalog{}, fmt.Errorf("observe native catalog: %w", err)
		}
	}
	initialFields, err := catalogObservation[CatalogField](observed, "issueFields", catalogFieldShape)
	if err != nil {
		return Catalog{}, err
	}
	initialTypes, err := catalogObservation[CatalogType](observed, "issueTypes", catalogTypeShape)
	if err != nil {
		return Catalog{}, err
	}
	fields, err := catalogPages(ctx, client, owner, "issueFields", "__typename ... on IssueFieldSingleSelect{id name options{id name}}", initialFields, client.Fields, catalogFieldShape)
	if err != nil {
		return Catalog{}, err
	}
	types, err := catalogPages(ctx, client, owner, "issueTypes", "id name isEnabled", initialTypes, client.Types, catalogTypeShape)
	if err != nil {
		return Catalog{}, err
	}
	return selectCatalog(fields, types)
}

func selectCatalog(fields []CatalogField, types []CatalogType) (Catalog, error) {
	var matches []CatalogField
	for _, field := range fields {
		if field.Name == "Priority" {
			matches = append(matches, field)
		}
	}
	if len(matches) != 1 || matches[0].Typename != "IssueFieldSingleSelect" || matches[0].ID == "" || matches[0].Options == nil {
		return Catalog{}, fault.Refusal{Reason: "Native single-select Priority field missing or ambiguous; ask the organization admin"}
	}
	result := Catalog{Field: PriorityField{ID: matches[0].ID, Options: matches[0].Options}, Types: []Named{}}
	for _, kind := range types {
		if kind.IsEnabled {
			result.Types = append(result.Types, kind.Named)
		}
	}
	return result, nil
}

func catalogObservation[T any](raw json.RawMessage, key string, validate func(jsonValue) bool) (Connection[T], error) {
	observation, err := decodeNative[struct{ Organization map[string]json.RawMessage }](raw)
	if err != nil {
		return Connection[T]{}, catalogUnavailable()
	}
	if err := validateNativeCost(raw); err != nil {
		return Connection[T]{}, catalogUnavailable()
	}
	result, err := decodeConnection[T](observation.Organization[key], validate)
	if err != nil {
		return Connection[T]{}, catalogUnavailable()
	}
	return result, nil
}

func catalogPages[T any](ctx context.Context, client Client, owner, key, selection string, initial Connection[T], collect Collector[T], validate func(jsonValue) bool) ([]T, error) {
	return collect(ctx, func(ctx context.Context, cursor *string) (Connection[T], error) {
		if cursor == nil {
			return initial, nil
		}
		query := "query($owner:String!,$cursor:String!){organization(login:$owner){" + key + "(first:10,after:$cursor){nodes{" + selection + "} pageInfo{hasNextPage endCursor}}} " + rateLimitSelection + "}"
		raw, err := client.API.GraphQL(ctx, query, map[string]any{"owner": owner, "cursor": *cursor}, false)
		if err != nil {
			return Connection[T]{}, fmt.Errorf("observe native catalog page: %w", err)
		}
		return catalogObservation[T](raw, key, validate)
	})
}

func catalogFieldShape(value jsonValue) bool {
	if !stringProperties(value, "__typename") {
		return false
	}
	for _, key := range []string{"id", "name"} {
		if item, exists := jsonProperty(value, key); exists {
			if _, ok := item.atom.(string); !ok {
				return false
			}
		}
	}
	if options, exists := jsonProperty(value, "options"); exists {
		if options.delimiter != '[' {
			return false
		}
		for _, option := range options.array {
			if !namedShape(option) {
				return false
			}
		}
	}
	return true
}

func catalogTypeShape(value jsonValue) bool {
	if !namedShape(value) {
		return false
	}
	enabled, _ := jsonProperty(value, "isEnabled")
	_, ok := enabled.atom.(bool)
	return ok
}

func catalogUnavailable() error {
	return fault.Refusal{Reason: "Native issue fields/types unavailable; ask the organization admin"}
}
