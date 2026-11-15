package configstore

import (
	"context"
	"fmt"
	"maps"

	"github.com/maddevsio/i247/internal/fault"
)

// Values contains schema-selected operational keys, not arbitrary config paths.
type Values map[string]any

// Store implementations preserve uncertain writes for explicit caller retry.
type Store interface {
	Read(context.Context) (Values, error)
	Set(context.Context, string, any, bool) error
	Unset(context.Context, string) error
}

// Schema is supplied by the owning config schema; Validate checks the entire
// effective operational projection, including cross-field constraints.
type Schema interface{ Validate(Values) error }

// Snapshot exposes effective values and their provenance without mutating input.
type Snapshot struct {
	Values  Values
	Sources map[string]string
}

// Overlay validates key eligibility before applying store precedence.
func Overlay(tracked, overrides Values, source string, schema Schema) (Snapshot, error) {
	effective := make(Values, len(tracked)+len(overrides))
	maps.Copy(effective, tracked)
	sources := make(map[string]string, len(tracked))
	for key := range tracked {
		sources[key] = "tracked"
	}
	for key, value := range overrides {
		if _, ok := tracked[key]; !ok {
			return Snapshot{}, fault.Refusal{Reason: "Not an operational key: " + key}
		}
		effective[key], sources[key] = value, source
	}
	if err := schema.Validate(effective); err != nil {
		return Snapshot{}, fmt.Errorf("validate operational values: %w", err)
	}
	return Snapshot{Values: effective, Sources: sources}, nil
}

// Change validates authorization, eligibility and the full next state before any
// write. Authorization is injected from the trusted caller, never inferred here.
func Change(ctx context.Context, store Store, tracked, current Values, key string, value any, unset bool, authorize func() error, schema Schema) (Values, error) {
	if err := authorize(); err != nil {
		return nil, err
	}
	next := make(Values, len(current)+1)
	maps.Copy(next, current)
	if _, ok := tracked[key]; !ok {
		return nil, fault.Refusal{Reason: "Not an operational key: " + key}
	}
	if unset {
		delete(next, key)
	} else {
		next[key] = value
	}
	if _, err := Overlay(tracked, next, "store", schema); err != nil {
		return nil, err
	}
	_, exists := current[key]
	if unset {
		if !exists {
			return next, nil
		}
		if err := store.Unset(ctx, key); err != nil {
			return nil, fmt.Errorf("remove operational override: %w", err)
		}
	} else if err := store.Set(ctx, key, value, exists); err != nil {
		return nil, fmt.Errorf("write operational override: %w", err)
	}
	return next, nil
}
