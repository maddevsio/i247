package command

import (
	"context"
	"io"
)

// Request preserves one invocation's process boundaries. Arguments contains the
// original argv after the executable, including the verb. Directory is the
// caller's working directory, never the executable's installation directory.
// The composition root supplies all three streams; handlers must not close them.
type Request struct {
	Directory string
	Arguments []string
	Stdin     io.Reader
	Stdout    io.Writer
	Stderr    io.Writer
}

// Handler executes a whole verb, writing output and progress to the supplied
// streams and returning any failure (including typed fault errors) unchanged.
// Slice-owned closures capture their injected ports. Keeping those dependencies
// out of this signature preserves command's standard-library-only boundary.
type Handler func(context.Context, Request) error

// Handler resolves executable code only for a complete, registered verb.
// Unknown and incomplete verbs return no handler, so dispatch can select TS
// before execution. An execution failure must never trigger fallback or replay.
func (r *Registry) Handler(name string) (Handler, bool) {
	entry, exists := r.entries[name]
	if !exists || !entry.Ready || entry.Handler == nil {
		return nil, false
	}
	return entry.Handler, true
}
