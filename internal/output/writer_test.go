package output

import (
	"bytes"
	"errors"
	"io"
	"testing"
)

func TestHandlerOutputJSONAndText(t *testing.T) {
	for _, test := range []struct {
		format Format
		want   string
	}{{JSON, "{\n  \"valid\": \"<yes>\"\n}\n"}, {Text, "valid\n"}} {
		var destination bytes.Buffer
		err := (Writer{Destination: &destination, Format: test.format}).Write(Response{Value: map[string]any{"valid": "<yes>"}, Text: "valid\n"})
		if err != nil || destination.String() != test.want {
			t.Fatalf("%q %v", destination.String(), err)
		}
	}
}

type shortWriter struct{}

func (shortWriter) Write([]byte) (int, error) { return 0, nil }

func TestHandlerOutputFailureBoundaries(t *testing.T) {
	var destination bytes.Buffer
	for _, writer := range []Writer{{Format: Text}, {Destination: &destination, Format: "invalid"}} {
		if err := writer.Write(Response{Text: "private"}); err == nil {
			t.Fatal("invalid output boundary accepted")
		}
	}
	if err := (Writer{Destination: &destination, Format: JSON}).Write(Response{Value: make(chan int)}); err == nil || destination.Len() != 0 {
		t.Fatal("encoding failure emitted data")
	}
	if err := (Writer{Destination: shortWriter{}, Format: Text}).Write(Response{Text: "value"}); !errors.Is(err, io.ErrShortWrite) {
		t.Fatal(err)
	}
}
