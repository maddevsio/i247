package githubtransport

import (
	"context"
	"errors"
	"fmt"
	"testing"

	"github.com/maddevsio/i247/internal/fault"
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

func TestPinnedTransportAdaptersHaveNoEffects(t *testing.T) {
	runner := &process{}
	client := Client{Process: runner}
	_, err := client.GraphQL(context.Background(), "mutation{write}", nil, true)
	var refusal fault.Refusal
	if !errors.As(err, &refusal) || runner.calls != 0 {
		t.Fatal("unimplemented GraphQL attempted an effect")
	}
	observed := false
	_, err = Pages(context.Background(), func(context.Context, *string) (Connection[int], error) {
		observed = true
		return Connection[int]{}, nil
	})
	if !errors.As(err, &refusal) || observed {
		t.Fatal("unimplemented pagination observed a page")
	}
	if _, err := CanonicalRepository("maddevsio/project-24-7"); !errors.As(err, &refusal) {
		t.Fatal("unimplemented identity returned a guessed value")
	}
}
