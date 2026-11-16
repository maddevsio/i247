package command

import "context"

// Decoder is the shared request-decoding boundary. Target is a nonnil pointer
// to the verb's request struct, with json tags naming both flags and payload
// fields. The owning verb retains semantic validation.
// Implementations decode the original Request arguments and selected payload,
// reject unknown flags/payload fields before execution, and reject payloads
// selecting trusted role/session. Startup selectors remain separate from data.
// JSON/Markdown input and flags must use the same field schema and refusals.
// This contract is published before implementation; unported verbs stay on TS.
type Decoder interface {
	Decode(context.Context, Request, any) error
}

// DecodeRefusal exposes input refusals without importing another core package.
// The composition root maps RefusalReason to its normal refused exit/output.
type DecodeRefusal interface {
	error
	RefusalReason() string
}

// UnknownField is the shared refusal for an undeclared flag or payload field.
// Field contains the caller's original field name, without interpreting it.
type UnknownField struct{ Field string }

// RefusalReason identifies the undeclared request field for the CLI boundary.
func (e UnknownField) RefusalReason() string { return "unknown request field: " + e.Field }
func (e UnknownField) Error() string         { return "refused: " + e.RefusalReason() }
