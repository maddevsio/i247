package output

import (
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

// Write emits one response. JSON uses Value; text uses Text. The pinned stub
// refuses before touching the destination until the adapter is implemented.
func (w Writer) Write(_ Response) error {
	return fault.Refusal{Reason: "handler output adapter not implemented"}
}
