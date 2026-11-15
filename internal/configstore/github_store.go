package configstore

import (
	"context"
	"encoding/json"
	"fmt"
	"strings"

	"github.com/maddevsio/i247/internal/fault"
)

// GitHubCall is injected by composition from the accounted transport adapter.
// It keeps configstore independent of its sibling githubtransport package.
type GitHubCall func(context.Context, []string, []byte) ([]byte, error)

// VariableStore persists schema-selected operational keys as repository variables.
// Each explicit retry rereads the store; failed writes are never replayed here.
type VariableStore struct {
	Repository string
	Allowed    Values
	Call       GitHubCall
}

type variable struct {
	Name  string `json:"name"`
	Value string `json:"value"`
}

func variableName(key string) string {
	var name strings.Builder
	name.WriteString("I247_")
	for _, char := range key {
		switch {
		case char >= 'a' && char <= 'z':
			name.WriteRune(char - 'a' + 'A')
		case char >= 'A' && char <= 'Z', char >= '0' && char <= '9':
			name.WriteRune(char)
		default:
			name.WriteByte('_')
		}
	}
	return name.String()
}

func (s VariableStore) request(ctx context.Context, suffix string, args []string, input []byte) ([]byte, error) {
	if s.Repository == "" {
		return nil, fault.Refusal{Reason: "GitHub operational store requires githubReadiness.repository"}
	}
	result, err := s.Call(ctx, append([]string{"api", "repos/" + s.Repository + "/actions/variables" + suffix}, args...), input)
	if err != nil {
		return nil, fault.Refusal{Reason: "Operational GitHub store unavailable; check repository variable permissions, observe config show and explicitly retry"}
	}
	return result, nil
}

// Read selects only declared I247 variables and refuses unknown managed names.
func (s VariableStore) Read(ctx context.Context) (Values, error) {
	result, err := s.request(ctx, "", []string{"--paginate", "--jq", ".variables[] | tojson"}, nil)
	if err != nil {
		return nil, err
	}
	names := make(map[string]string, len(s.Allowed))
	for key := range s.Allowed {
		names[variableName(key)] = key
	}
	values := make(Values)
	for _, line := range strings.Split(strings.TrimSpace(string(result)), "\n") {
		if line == "" {
			continue
		}
		var item variable
		if err := json.Unmarshal([]byte(line), &item); err != nil {
			return nil, fmt.Errorf("decode operational variable: %w", err)
		}
		key, known := names[item.Name]
		if !known {
			if strings.HasPrefix(item.Name, "I247_") {
				return nil, fault.Refusal{Reason: "Unknown operational variable: " + item.Name}
			}
			continue
		}
		value, err := ParseValue([]byte(item.Value))
		if err != nil {
			return nil, err
		}
		values[key] = value
	}
	return values, nil
}

// Set chooses PATCH for a previously observed override, otherwise POST.
func (s VariableStore) Set(ctx context.Context, key string, value any, exists bool) error {
	encoded, err := json.Marshal(value)
	if err != nil {
		return fmt.Errorf("encode operational value: %w", err)
	}
	payload, err := json.Marshal(variable{Name: variableName(key), Value: string(encoded)})
	if err != nil {
		return fmt.Errorf("encode operational variable: %w", err)
	}
	method, suffix := "POST", ""
	if exists {
		method, suffix = "PATCH", "/"+variableName(key)
	}
	_, err = s.request(ctx, suffix, []string{"--method", method, "--input", "-"}, payload)
	return err
}

// Unset deletes an override only after the caller has observed its presence.
func (s VariableStore) Unset(ctx context.Context, key string) error {
	_, err := s.request(ctx, "/"+variableName(key), []string{"--method", "DELETE"}, nil)
	return err
}
