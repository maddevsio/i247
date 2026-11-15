package native

import (
	"context"
	"flag"
	"fmt"
	"io"

	"github.com/maddevsio/i247/internal/command"
	"github.com/maddevsio/i247/internal/fault"
)

// inventoryHandler captures the bundled catalog, without filesystem or GitHub
// observations. Readiness remains false until help/schema/HTML are integrated.
func inventoryHandler(catalog []byte) command.Handler {
	return func(_ context.Context, request command.Request) error {
		format, err := inventoryFormat(request.Arguments)
		if err != nil {
			return err
		}
		result := string(catalog)
		if format == "text" {
			rows, err := parseInventory(catalog)
			if err != nil {
				return err
			}
			result = inventoryText(rows)
		}
		if _, err := io.WriteString(request.Stdout, result); err != nil {
			return fmt.Errorf("write GitHub inventory: %w", err)
		}
		return nil
	}
}

func inventoryFormat(arguments []string) (string, error) {
	refusal := fault.Refusal{Reason: "github-inventory accepts config and format only"}
	if len(arguments) == 0 || arguments[0] != "github-inventory" {
		return "", refusal
	}
	flags := flag.NewFlagSet("github-inventory", flag.ContinueOnError)
	flags.SetOutput(io.Discard)
	format := flags.String("format", "text", "output format")
	flags.String("config", "", "configuration override")
	if err := flags.Parse(arguments[1:]); err != nil {
		return "", refusal
	}
	if flags.NArg() != 0 {
		return "", refusal
	}
	if *format != "text" && *format != "json" {
		return "", fault.Refusal{Reason: "GitHub inventory Go output is incomplete for format " + *format}
	}
	return *format, nil
}
