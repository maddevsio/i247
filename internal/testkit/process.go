package testkit

import (
	"context"

	"github.com/maddevsio/i247/internal/ports"
)

// ProcessFunc supplies controlled observations, including signals/spawn errors,
// without running a real process or reimplementing timeout/capture decisions.
// Tests inspect the requested bounds and return the observed result explicitly.
type ProcessFunc func(context.Context, ports.ProcessRequest) ports.ProcessResult

// Run delegates to the controlled process observation.
func (f ProcessFunc) Run(ctx context.Context, request ports.ProcessRequest) ports.ProcessResult {
	return f(ctx, request)
}
