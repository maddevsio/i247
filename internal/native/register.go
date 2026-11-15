package native

import (
	"fmt"

	"github.com/maddevsio/i247/internal/command"
)

// RegisterCommands keeps dispatch on TS until the complete execution boundary
// (including help, schema and HTML output) passes installed CLI conformance.
func RegisterCommands(registry *command.Registry) error {
	if err := registry.Register(command.Descriptor{
		Name: "github-inventory", Ready: false, Handler: inventoryHandler(inventoryData),
	}); err != nil {
		return fmt.Errorf("register GitHub inventory: %w", err)
	}
	return nil
}
