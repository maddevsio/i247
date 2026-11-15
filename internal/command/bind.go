package command

import "fmt"

// Bind installs or replaces execution code for an existing descriptor. The
// composition root constructs the handler with its package-owned dependencies.
// Binding never changes conformance readiness. A nil handler clears the binding;
// an unbound descriptor is never advertised or dispatched, even when ready.
func (r *Registry) Bind(name string, handler Handler) error {
	entry, exists := r.entries[name]
	if !exists {
		return fmt.Errorf("cannot bind unknown command: %s", name)
	}
	entry.Handler = handler
	r.entries[name] = entry
	return nil
}
