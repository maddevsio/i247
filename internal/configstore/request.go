package configstore

import (
	"encoding/json"
	"fmt"
	"io"
	"slices"
	"strings"

	"github.com/maddevsio/i247/internal/command"
	"github.com/maddevsio/i247/internal/fault"
)

func parseInvocation(request command.Request) (invocation, error) {
	flags := make(map[string]string)
	args := request.Arguments
	if len(args) > 0 && args[0] == "config" {
		args = args[1:]
	}
	for index := 0; index < len(args); index++ {
		argument := args[index]
		if !strings.HasPrefix(argument, "--") {
			if flags["command"] != "" {
				return invocation{}, fault.Refusal{Reason: "unexpected config positional"}
			}
			flags["command"] = argument
			continue
		}
		name, value, assigned := strings.Cut(strings.TrimPrefix(argument, "--"), "=")
		if name == "quiet" {
			continue
		}
		if !assigned {
			index++
			if index == len(args) {
				return invocation{}, fault.Refusal{Reason: "missing flag value: " + name}
			}
			value = args[index]
		}
		flags[name] = value
	}
	if err := mergeInput(flags, request.Stdin); err != nil {
		return invocation{}, err
	}
	return validateInvocation(flags)
}

func validateInvocation(flags map[string]string) (invocation, error) {
	for name := range flags {
		switch name {
		case "command", "project", "config", "role", "session", "key", "value", "format":
		default:
			return invocation{}, fault.Refusal{Reason: "unknown payload field: " + name}
		}
	}
	input := invocation{Command: flags["command"], Project: flags["project"], Config: flags["config"], Role: flags["role"], Session: flags["session"], Key: flags["key"], Value: flags["value"], Format: flags["format"]}
	_, input.HasValue = flags["value"]
	switch input.Command {
	case "show", "set", "unset", "reference":
	default:
		return invocation{}, fault.Refusal{Reason: "config command is not complete"}
	}
	if input.Project == "" && input.Command != "reference" {
		return invocation{}, fault.Refusal{Reason: "config requires --project"}
	}
	if input.Command == "show" && (input.Key != "" || input.HasValue) {
		return invocation{}, fault.Refusal{Reason: "config show does not accept --key or --value"}
	}
	if !configFormat(input.Command, input.Format) {
		return invocation{}, fault.Refusal{Reason: "unsupported config format"}
	}

	return input, nil
}

func mergeInput(flags map[string]string, input io.Reader) error {
	path := flags["input"]
	if path == "" {
		return nil
	}
	{
		if path != "-" {
			return fault.Refusal{Reason: "config input currently requires stdin"}
		}
		payload, err := io.ReadAll(input)
		if err != nil {
			return fmt.Errorf("read config input: %w", err)
		}
		var fields map[string]any
		if err := json.Unmarshal(payload, &fields); err != nil {
			return fault.Refusal{Reason: "invalid JSON input"}
		}
		for name, value := range fields {
			if name == "role" || name == "session" {
				return fault.Refusal{Reason: "identity requires trusted startup flags"}
			}
			stringValue, ok := value.(string)
			if !ok {
				return fault.Refusal{Reason: "expected string input field: " + name}
			}
			if _, exists := flags[name]; !exists {
				flags[name] = stringValue
			}
		}
		delete(flags, "input")
	}
	return nil
}

func configFormat(command, format string) bool {
	formats := []string{"", "text", "brief", "markdown"}
	if command == "reference" {
		formats = append(formats, "md")
	} else {
		formats = append(formats, "json")
	}
	return slices.Contains(formats, format)
}
