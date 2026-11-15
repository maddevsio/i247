// Package ports defines primitive boundaries implemented by platform adapters.
// Wire envelopes deliberately contain no domain DTOs or adapter dependencies.
package ports

import (
	"context"
	"io"
	"time"
)

// Process runs an installed PATH command with its original invocation streams.
type Process interface {
	Run(context.Context, string, []string, string, []string, io.Reader, io.Writer, io.Writer) (int, error)
}

// Filesystem is the configuration discovery boundary; paths belong to the caller.
type Filesystem interface {
	ReadFile(string) ([]byte, error)
	Stat(string) (bool, error)
}

// Clock supplies wall time and cancellation-aware waiting.
type Clock interface {
	Now() time.Time
	Wait(context.Context, time.Duration) error
}

// Transport exchanges opaque request and response payloads.
type Transport interface {
	Request(context.Context, []byte) ([]byte, error)
}
