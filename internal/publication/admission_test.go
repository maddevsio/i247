package publication

import (
	"context"
	"errors"
	"fmt"
	"testing"

	"github.com/maddevsio/i247/internal/fault"
)

func TestBusyClassification(t *testing.T) {
	state := fixture()
	foreign := Actor{Role: "reviewer", SessionID: "other"}
	cases := []error{
		RefuseUnfinishedCommand(state, foreign, fixed),
		RefusePendingPublication(state, "other", nil, fixed),
	}
	for _, busy := range cases {
		wrapped := fmt.Errorf("consumer: %w", busy)
		var observed interface{ AdmissionBusy() bool }
		if !errors.As(wrapped, &observed) || !observed.AdmissionBusy() {
			t.Fatal(wrapped)
		}
		var refusal fault.Refusal
		if !errors.As(wrapped, &refusal) || fault.ExitCode(wrapped) != 2 {
			t.Fatal(wrapped)
		}
	}
	finisher, _, project := setupFinisher()
	project.publishError = errTest
	_, err := finisher.Finish(context.Background(), "request", false, true)
	var busy interface{ AdmissionBusy() bool }
	if errors.As(err, &busy) || fault.ExitCode(err) != 2 {
		t.Fatal("publication failure admitted automatic retry", err)
	}
	if errors.As(fault.UnknownEffect{Cause: errTest}, &busy) {
		t.Fatal("unknown effect admitted automatic retry")
	}
}
