package command

import (
	"errors"
	"fmt"
	"testing"
)

func TestUnknownFieldRefusal(t *testing.T) {
	t.Parallel()
	var refusal DecodeRefusal
	wrapped := fmt.Errorf("decode harness-install: %w", UnknownField{Field: "unexpected"})
	if !errors.As(wrapped, &refusal) {
		t.Fatal("unknown field lost its refusal classification")
	}
	if refusal.RefusalReason() != "unknown request field: unexpected" {
		t.Fatalf("wrong field diagnostic: %s", refusal.RefusalReason())
	}
	if refusal.Error() != "refused: unknown request field: unexpected" {
		t.Fatalf("wrong refusal output: %v", refusal)
	}
}
