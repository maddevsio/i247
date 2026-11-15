package throttle

import (
	"testing"
	"time"
)

func TestAggregateWindows(t *testing.T) {
	now := time.Date(2026, 11, 16, 0, 0, 0, 0, time.UTC)
	soon, later, past := now.Add(time.Hour), now.Add(2*time.Hour), now.Add(-time.Hour)
	low, high := 10.0, 50.0
	windows := []Window{{Remaining: &high, Reset: &soon}, {Remaining: &low, Reset: &later}, {Remaining: &low, Reset: &past}}
	result := AggregateWindows(windows, now)
	if !result.Complete || *result.Remaining != low || !result.Reset.Equal(later) {
		t.Fatalf("%+v", result)
	}
	*result.Remaining = 0
	if low != 10 {
		t.Fatal("mutable snapshot alias")
	}
	windows = append(windows, Window{})
	result = AggregateWindows(windows, now)
	if result.Complete || result.Reset != nil || *result.Remaining != low {
		t.Fatalf("%+v", result)
	}
	result = AggregateWindows([]Window{{Remaining: &high, Expired: true}}, now)
	if result.Complete || result.Remaining != nil {
		t.Fatal(result)
	}
	if AggregateWindows(nil, now).Complete {
		t.Fatal("empty observation complete")
	}
	for _, test := range []struct{ previous, current, want *time.Time }{
		{&soon, &later, &later}, {&later, &soon, &later}, {nil, &soon, nil}, {&soon, nil, nil},
	} {
		got := ResetHorizon(test.previous, test.current)
		if (got == nil) != (test.want == nil) || got != nil && !got.Equal(*test.want) {
			t.Fatalf("got %v want %v", got, test.want)
		}
	}
}
