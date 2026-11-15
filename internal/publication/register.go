// Package publication owns shared canonical writes and explicit publication recovery.
// Domain validation and candidate rendering are supplied by the owning slice.
package publication

import "github.com/maddevsio/i247/internal/command"

// RegisterCommands exposes no verbs: publication is a shared service only.
func RegisterCommands(_ *command.Registry) error { return nil }
