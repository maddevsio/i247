package configstore

import (
	"fmt"

	"github.com/maddevsio/i247/internal/command"
)

// RegisterCommands keeps config on the existing runtime until the whole verb,
// including reference/check/labels and all recorded scenarios, is complete.
func RegisterCommands(registry *command.Registry) error {
	if err := registry.Register(command.Descriptor{Name: "config", Ready: false}); err != nil {
		return fmt.Errorf("register config: %w", err)
	}
	return nil
}
