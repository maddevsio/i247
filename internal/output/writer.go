package output

import (
	"bytes"
	"encoding/json"
	"fmt"
	"io"

	"github.com/maddevsio/i247/internal/fault"
)

// Text selects plain text on the handler's supplied output stream.
const Text Format = "text"

// Response carries machine data and a text projection for one handler response.
// It is independent of command dispatch and domain service implementations.
type Response struct {
	Value any
	Text  string
}

// Writer is bound by executable composition to Request.Stdout and a supported
// output format. It must never write to global process streams or close the sink.
type Writer struct {
	Destination io.Writer
	Format      Format
}

// Write emits one response to the supplied stream. Encoding completes before
// touching the destination so invalid JSON values cannot emit partial documents.
func (w Writer) Write(response Response) error {
	if w.Destination == nil {
		return fault.Refusal{Reason: "handler output destination is missing"}
	}
	var buffer bytes.Buffer
	if w.Format == JSON {
		encoder := json.NewEncoder(&buffer)
		encoder.SetIndent("", "  ")
		encoder.SetEscapeHTML(false)
		if err := encoder.Encode(response.Value); err != nil {
			return fmt.Errorf("encode handler JSON: %w", err)
		}
	} else {
		if w.Format != Text {
			return fault.Refusal{Reason: "unsupported handler output format: " + string(w.Format)}
		}
		buffer.WriteString(response.Text)
	}
	if _, err := io.Copy(w.Destination, &buffer); err != nil {
		return fmt.Errorf("write handler output: %w", err)
	}
	return nil
}
