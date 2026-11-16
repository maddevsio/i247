package native

import (
	"errors"
	"fmt"
	"io/fs"
	"path/filepath"

	"github.com/maddevsio/i247/internal/fault"
	"github.com/maddevsio/i247/internal/ports"
)

// PlanFilesystem extends the injected filesystem with immutable intent writes.
// WriteExclusive must preserve fs.ErrExist and flush before reporting success.
type PlanFilesystem interface {
	ports.RuntimeFilesystem
	MkdirAll(string, fs.FileMode) error
	WriteExclusive(string, []byte, fs.FileMode, bool) error
}

// PlanStore persists native intent before mutation, without host filesystem access.
type PlanStore struct{ Files PlanFilesystem }

// Save validates and exclusively creates a plan, or verifies the existing intent.
func (store PlanStore) Save(path string, plan Plan) (string, error) {
	if err := ValidatePlan(plan); err != nil {
		return "", err
	}
	manifest := planJSON(plan)
	expected := digestValue(manifest)
	if err := store.Files.MkdirAll(filepath.Dir(path), 0o777); err != nil {
		return "", fmt.Errorf("create native plan directory: %w", err)
	}
	document := jsonValue{delimiter: '{', object: []jsonMember{{key: "manifest", value: manifest}, {key: "digest", value: jsonValue{atom: expected}}}}
	encoded := append(appendJSONValue(nil, document, 0), '\n')
	if err := store.Files.WriteExclusive(path, encoded, 0o600, true); err != nil {
		if !errors.Is(err, fs.ErrExist) {
			return "", fmt.Errorf("save native plan: %w", err)
		}
		if _, err := store.Load(path, expected); err != nil {
			return "", err
		}
	}
	return expected, nil
}

// Load normalizes the saved schema before checking both persisted and approved digests.
func (store PlanStore) Load(path, expected string) (Plan, error) {
	data, err := store.Files.ReadFile(path)
	if err != nil {
		return Plan{}, fmt.Errorf("read native plan: %w", err)
	}
	document, err := parseDomainJSON(data)
	if err != nil {
		return Plan{}, err
	}
	manifest, exists := jsonProperty(document, "manifest")
	if !exists {
		return Plan{}, fault.Refusal{Reason: "Native plan manifest missing"}
	}
	plan, err := decodePlan(manifest)
	if err != nil {
		return Plan{}, err
	}
	saved, _ := jsonProperty(document, "digest")
	if saved.atom != expected || digestValue(planJSON(plan)) != expected {
		return Plan{}, fault.Refusal{Reason: "Native plan digest mismatch; use the approved dry-run digest"}
	}
	return plan, nil
}
