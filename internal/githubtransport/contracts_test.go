package githubtransport

import (
	"errors"
	"fmt"
	"testing"
)

func TestRateLimitRemainsReachable(t *testing.T) {
	cause := errors.New("quota exhausted")
	wrapped := fmt.Errorf("observe GitHub: %w", RateLimit{Cause: cause})
	var classified interface{ RateLimited() bool }
	if !errors.As(wrapped, &classified) || !classified.RateLimited() || !errors.Is(wrapped, cause) {
		t.Fatal("rate classification or cause lost")
	}
	if wrapped.Error() != "observe GitHub: GitHub rate limit: quota exhausted" {
		t.Fatal(wrapped)
	}
}
