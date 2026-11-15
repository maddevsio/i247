// Package throttle evaluates admission observations without hidden clocks or I/O.
package throttle

import "time"

// Window preserves absent remaining/reset facts rather than synthesizing zeros.
type Window struct {
	Remaining *float64
	Reset     *time.Time
	Expired   bool
}

// Aggregate is conservative across anonymous pools: recovery requires every
// active window, and an unknown reset cannot shorten a known restriction.
type Aggregate struct {
	Remaining *float64
	Reset     *time.Time
	Complete  bool
}

// AggregateWindows projects active quota windows at an injected instant.
func AggregateWindows(windows []Window, now time.Time) Aggregate {
	result := Aggregate{Complete: true}
	active, known := 0, 0
	unknownReset := false
	for _, window := range windows {
		if window.Reset != nil && !window.Reset.After(now) {
			continue
		}
		active++
		if window.Reset == nil {
			unknownReset = true
		} else if result.Reset == nil || window.Reset.After(*result.Reset) {
			reset := *window.Reset
			result.Reset = &reset
		}
		if window.Remaining == nil || window.Expired {
			continue
		}
		known++
		if result.Remaining == nil || *window.Remaining < *result.Remaining {
			remaining := *window.Remaining
			result.Remaining = &remaining
		}
	}
	if unknownReset {
		result.Reset = nil
	}
	result.Complete = active > 0 && active == known
	return result
}

// ResetHorizon retains the later observation; unknown remains unbounded.
func ResetHorizon(previous, current *time.Time) *time.Time {
	if previous == nil || current == nil {
		return nil
	}
	selected := *current
	if previous.After(*current) {
		selected = *previous
	}
	return &selected
}
