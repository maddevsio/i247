package fault

import (
	"errors"
	"fmt"
	"testing"
)

func TestExitCode(t *testing.T) {
	t.Parallel()
	refusal := Refusal{Reason: "missing role"}
	cause := errors.New("connection lost after write")
	unknown := UnknownEffect{Cause: cause}
	for _, row := range []struct {
		err  error
		code int
	}{{nil, 0}, {refusal, 2}, {fmt.Errorf("input: %w", refusal), 2}, {unknown, 1}, {cause, 1}} {
		if got := ExitCode(row.err); got != row.code {
			t.Errorf("ExitCode(%v) = %d, want %d", row.err, got, row.code)
		}
	}
	if refusal.Error() != "refused: missing role" || unknown.Error() != "unknown effect: "+cause.Error() {
		t.Fatal("error rendering changed")
	}
	if !errors.Is(unknown, cause) {
		t.Fatal("unknown effect lost cause")
	}
}
