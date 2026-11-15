// Package fault owns typed refusals and unknown external-effect failures.
package fault

import "errors"

// Refusal reports a command rejected before its requested effect.
type Refusal struct{ Reason string }

func (r Refusal) Error() string { return "refused: " + r.Reason }

// UnknownEffect preserves an uncertain effect without authorizing a retry.
type UnknownEffect struct{ Cause error }

func (e UnknownEffect) Error() string { return "unknown effect: " + e.Cause.Error() }
func (e UnknownEffect) Unwrap() error { return e.Cause }

// ExitCode maps refusals separately from execution failures.
func ExitCode(err error) int {
	if err == nil {
		return 0
	}
	var refusal Refusal
	if errors.As(err, &refusal) {
		return 2
	}
	return 1
}
