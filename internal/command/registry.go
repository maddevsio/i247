// Package command owns registration contracts without importing any slice.
package command

import (
	"fmt"
	"slices"
)

// Descriptor is registered locally by a complete verb's owning package.
// Ready stays false until the entire slice passes the shared conformance suite.
type Descriptor struct {
	Name    string  `json:"name"`
	Ready   bool    `json:"ready"`
	Handler Handler `json:"-"`
}

// Registry holds registrations for one executable composition.
type Registry struct{ entries map[string]Descriptor }

// Register rejects duplicate verbs, including unready registrations.
func (r *Registry) Register(entry Descriptor) error {
	if r.entries == nil {
		r.entries = make(map[string]Descriptor)
	}
	if _, exists := r.entries[entry.Name]; exists {
		return fmt.Errorf("duplicate command: %s", entry.Name)
	}
	if entry.Ready && entry.Handler == nil {
		return fmt.Errorf("ready command has no handler: %s", entry.Name)
	}
	r.entries[entry.Name] = entry
	return nil
}

// Capabilities returns only complete verbs, in a deterministic order.
func (r *Registry) Capabilities() []string {
	ready := make([]string, 0, len(r.entries))
	for name, entry := range r.entries {
		if entry.Ready {
			ready = append(ready, name)
		}
	}
	slices.Sort(ready)
	return ready
}
