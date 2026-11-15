// Command i247 is the executable composition root above all domain packages.
package main

import (
	"encoding/json"
	"fmt"
	"io"
	"os"

	"github.com/maddevsio/i247/internal/command"
	"github.com/maddevsio/i247/internal/fault"
)

func run(args []string, output io.Writer) error {
	registry := &command.Registry{}
	if err := registerCommands(registry); err != nil {
		return fmt.Errorf("register commands: %w", err)
	}
	if len(args) == 1 && args[0] == "--capabilities" {
		if err := json.NewEncoder(output).Encode(registry.Capabilities()); err != nil {
			return fmt.Errorf("write capabilities: %w", err)
		}
		return nil
	}
	return fault.Refusal{Reason: "no complete Go slice selected"}
}

func main() {
	if err := run(os.Args[1:], os.Stdout); err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(fault.ExitCode(err))
	}
}
