// Package configstore resolves repository configuration and operational overrides.
// It never derives configuration locations from the executable installation.
package configstore

import (
	"fmt"
	"path/filepath"

	"github.com/maddevsio/i247/internal/fault"
	"github.com/maddevsio/i247/internal/ports"
)

// Location binds relative resources to the selected configuration's directory.
type Location struct{ Path, Root string }

// ResolvePath resolves an absolute or repository-relative resource.
func (l Location) ResolvePath(path string) string {
	if filepath.IsAbs(path) {
		return filepath.Clean(path)
	}
	return filepath.Join(l.Root, path)
}

// Discover selects an explicit override or the nearest ancestor i247.yaml.
// Directory must be absolute: callers preserve the original invocation cwd.
func Discover(fs ports.Filesystem, directory, override string) (Location, error) {
	if !filepath.IsAbs(directory) {
		return Location{}, fault.Refusal{Reason: "configuration discovery requires an absolute cwd"}
	}
	root := filepath.Clean(directory)
	if override != "" {
		path := (Location{Root: root}).ResolvePath(override)
		exists, err := fs.Stat(path)
		if err != nil {
			return Location{}, fmt.Errorf("configuration stat: %w", err)
		}
		if !exists {
			return Location{}, fault.Refusal{Reason: "configuration not found: " + path}
		}
		return Location{Path: path, Root: filepath.Dir(path)}, nil
	}
	for {
		path := filepath.Join(root, "i247.yaml")
		exists, err := fs.Stat(path)
		if err != nil {
			return Location{}, fmt.Errorf("configuration stat: %w", err)
		}
		if exists {
			return Location{Path: path, Root: root}, nil
		}
		parent := filepath.Dir(root)
		if parent == root {
			return Location{}, fault.Refusal{Reason: "No i247.yaml found; select --config or initialize this repository"}
		}
		root = parent
	}
}
