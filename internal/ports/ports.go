// Package ports defines primitive boundaries implemented by platform adapters.
// Wire envelopes deliberately contain no domain DTOs or adapter dependencies.
package ports

import (
	"context"
	"time"
)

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
