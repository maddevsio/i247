package ports

import (
	"context"
	"io"
	"time"
)

// ProcessRequest preserves argv, cwd, environment and input without a shell.
// Timeout and OutputLimit must be positive. OutputLimit bounds the combined
// stdout/stderr bytes retained AND forwarded to the optional output streams.
// Adapters must terminate the process group on limit, timeout or cancellation;
// they must drain/reap it before returning, without replaying the invocation.
type ProcessRequest struct {
	Command     string
	Arguments   []string
	Directory   string
	Environment []string
	Stdin       io.Reader
	Stdout      io.Writer
	Stderr      io.Writer
	Timeout     time.Duration
	OutputLimit int64
}

// KillReason records why the adapter requested process-group termination.
// Signal independently records the observed termination, when available.
type KillReason string

const (
	// KillNone means the adapter did not request termination.
	KillNone KillReason = ""
	// KillOutputLimit means the bounded output budget was exceeded.
	KillOutputLimit KillReason = "output-limit"
	// KillTimeout means the invocation deadline elapsed.
	KillTimeout KillReason = "timeout"
	// KillCanceled means the caller canceled the invocation.
	KillCanceled KillReason = "canceled"
)

// ProcessResult distinguishes a spawn failure, a nonzero exit and a signal.
// ExitStatus is nil when no exit code was observed, including spawn failures
// and signal termination. SpawnError is only for failures to start; WaitError
// preserves failures after start without inventing a successful exit status.
// Captures contain bounded prefixes. Truncated records discarded output.
type ProcessResult struct {
	ExitStatus *int
	Signal     string
	SpawnError error
	WaitError  error
	Stdout     []byte
	Stderr     []byte
	Truncated  bool
	KillReason KillReason
}

// Process is the single bounded execution boundary for all CLI slices.
// Implementations enforce ProcessRequest bounds; nonzero exit is result data.
type Process interface {
	Run(context.Context, ProcessRequest) ProcessResult
}
