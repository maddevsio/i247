package configstore

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"slices"
	"strings"

	"github.com/maddevsio/i247/internal/command"
	"github.com/maddevsio/i247/internal/fault"
	"github.com/maddevsio/i247/internal/ports"
)

// Environment binds platform services at executable composition; no global state
// or sibling imports are needed. ReleasedWriter must check trusted runtime state.
type Environment struct {
	Filesystem     ports.Filesystem
	Store          func(context.Context, Document, string) (Store, string, error)
	ReleasedWriter func(context.Context, Document, string) error
}

type invocation struct {
	Command, Project, Config, Role, Session, Key, Value, Format string
	HasValue                                                    bool
}

type valueRow struct {
	Key    string `json:"key"`
	Value  any    `json:"value"`
	Source string `json:"source"`
}
type showResult struct {
	Project string     `json:"project"`
	Values  []valueRow `json:"values"`
}

// NewHandler captures explicitly provided services for the whole config verb.
// Registry readiness remains false until all config scenarios pass.
func NewHandler(environment Environment) command.Handler {
	return func(ctx context.Context, request command.Request) error {
		input, err := parseInvocation(request)
		if err != nil {
			return err
		}
		if input.Command == "reference" {
			result, err := Reference(input.Format)
			if err != nil {
				return err
			}
			if _, err := io.WriteString(request.Stdout, result); err != nil {
				return fmt.Errorf("write config reference: %w", err)
			}
			return nil
		}
		document, err := Load(environment.Filesystem, request.Directory, input.Config)
		if err != nil {
			return err
		}
		return executeConfig(ctx, environment, document, input, request.Stdout)
	}
}

func executeConfig(ctx context.Context, environment Environment, document Document, input invocation, output io.Writer) error {
	tracked, err := document.Operational(input.Project)
	if err != nil {
		return err
	}
	store, source, err := environment.Store(ctx, document, input.Project)
	if err != nil {
		return fmt.Errorf("select operational store: %w", err)
	}
	current := Values{}
	if store != nil {
		current, err = store.Read(ctx)
		if err != nil {
			return fmt.Errorf("read operational store: %w", err)
		}
	}
	schema := projection{document: document, project: input.Project}
	if input.Command == "set" || input.Command == "unset" {
		current, err = changeConfig(ctx, environment, document, input, store, tracked, current, schema)
		if err != nil {
			return err
		}
	}
	effective, err := Overlay(tracked, current, source, schema)
	if err != nil {
		return err
	}
	return writeShow(output, input, effective)
}

func changeConfig(ctx context.Context, environment Environment, document Document, input invocation, store Store, tracked, current Values, schema Schema) (Values, error) {
	if input.Key == "" || input.Role == "" || input.Session == "" || input.Command == "set" && !input.HasValue {
		return nil, fault.Refusal{Reason: "config set/unset requires --key --role --session; set also requires --value"}
	}
	if input.Command == "unset" && input.HasValue {
		return nil, fault.Refusal{Reason: "config unset does not accept --value"}
	}
	authorize := func() error {
		for _, permission := range []string{"github.update", "config.operational"} {
			if err := document.Authorize(input.Role, input.Session, permission); err != nil {
				return err
			}
		}
		if err := environment.ReleasedWriter(ctx, document, input.Project); err != nil {
			return fmt.Errorf("released writer: %w", err)
		}
		return nil
	}
	var value any
	if input.Command == "set" {
		parsed, err := ParseValue([]byte(input.Value))
		if err != nil {
			return nil, err
		}
		value = parsed
	}
	if store == nil {
		return nil, fault.Refusal{Reason: "No operational store configured"}
	}
	return Change(ctx, store, tracked, current, input.Key, value, input.Command == "unset", authorize, schema)
}

// Authorize checks trusted startup identity against configured capabilities.
func (d Document) Authorize(role, session, capability string) error {
	permissions := array(dictionary(dictionary(d.Data["roles"])[role])["permissions"])
	if strings.TrimSpace(session) == "" || !slices.Contains(permissions, any(capability)) {
		return fault.Refusal{Reason: "Forbidden: " + capability}
	}
	return nil
}

func writeShow(output io.Writer, input invocation, snapshot Snapshot) error {
	keys := make([]string, 0, len(snapshot.Values))
	for key := range snapshot.Values {
		keys = append(keys, key)
	}
	slices.Sort(keys)
	result := showResult{Project: input.Project, Values: make([]valueRow, 0, len(keys))}
	for _, key := range keys {
		result.Values = append(result.Values, valueRow{Key: key, Value: snapshot.Values[key], Source: snapshot.Sources[key]})
	}
	if input.Format == "json" {
		encoder := json.NewEncoder(output)
		encoder.SetIndent("", "  ")
		if err := encoder.Encode(result); err != nil {
			return fmt.Errorf("write config result: %w", err)
		}
		return nil
	}
	for _, row := range result.Values {
		value, err := json.Marshal(row.Value)
		if err != nil {
			return fmt.Errorf("encode config result: %w", err)
		}
		if _, err := fmt.Fprintf(output, "%s: %s (%s)\n", row.Key, value, row.Source); err != nil {
			return fmt.Errorf("write config row: %w", err)
		}
	}
	return nil
}
