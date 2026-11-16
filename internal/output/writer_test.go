package output

import (
	"bytes"
	"errors"
	"testing"

	"github.com/maddevsio/i247/internal/fault"
)

func TestPinnedOutputLeavesDestinationUntouched(t *testing.T) {
	var destination bytes.Buffer
	writer := Writer{Destination: &destination, Format: JSON}
	err := writer.Write(Response{Value: map[string]any{"valid": true}, Text: "valid"})
	var refusal fault.Refusal
	if !errors.As(err, &refusal) || destination.Len() != 0 {
		t.Fatal("unimplemented output emitted a partial response")
	}
	writer.Format = Text
	if err := writer.Write(Response{Text: "valid"}); !errors.As(err, &refusal) || destination.Len() != 0 {
		t.Fatal("unimplemented text output emitted data")
	}
}
