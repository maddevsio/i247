package configstore

import (
	"context"
	"errors"
	"fmt"
	"io/fs"
	"path/filepath"
	"strings"

	"go.yaml.in/yaml/v3"
)

// FileBackend supplies atomic persistence and live ignore observations. Atomic
// writes must use a private temporary file, rename, and cleanup on failure.
type FileBackend interface {
	ReadFile(string) ([]byte, error)
	WriteAtomic(string, []byte) error
	Ignored(context.Context, string, string) (bool, error)
}

// FileStore enforces repository-safe paths before reading or writing overrides.
type FileStore struct {
	Path, Root string
	Backend    FileBackend
}

func (s FileStore) check(ctx context.Context) error {
	relative, err := filepath.Rel(s.Root, s.Path)
	if err != nil {
		return fmt.Errorf("operational store path: %w", err)
	}
	if relative == ".." || strings.HasPrefix(relative, ".."+string(filepath.Separator)) {
		return nil
	}
	ignored, err := s.Backend.Ignored(ctx, s.Root, relative)
	if err != nil {
		return fmt.Errorf("observe ignored operational path: %w", err)
	}
	if !strings.HasPrefix(filepath.ToSlash(relative), ".state/") || !ignored {
		return problem("operational.path", "Operational file must be outside the project or under ignored .state/")
	}
	return nil
}

// Read treats an absent safe file as an empty store.
func (s FileStore) Read(ctx context.Context) (Values, error) {
	if err := s.check(ctx); err != nil {
		return nil, err
	}
	source, err := s.Backend.ReadFile(s.Path)
	if errors.Is(err, fs.ErrNotExist) {
		return Values{}, nil
	}
	if err != nil {
		return nil, fmt.Errorf("read operational file: %w", err)
	}
	value, err := ParseValue(source)
	if err != nil {
		return nil, err
	}
	values := dictionary(value)
	if values == nil {
		return nil, problem("operational.path", "expected operational key/value object")
	}
	return Values(values), nil
}

func (s FileStore) persist(ctx context.Context, values Values) error {
	if err := s.check(ctx); err != nil {
		return err
	}
	source, err := yaml.Marshal(map[string]any(values))
	if err != nil {
		return fmt.Errorf("encode operational file: %w", err)
	}
	if err := s.Backend.WriteAtomic(s.Path, source); err != nil {
		return fmt.Errorf("persist operational file: %w", err)
	}
	return nil
}

// Set rereads the file before atomically replacing its complete contents.
func (s FileStore) Set(ctx context.Context, key string, value any, _ bool) error {
	current, err := s.Read(ctx)
	if err != nil {
		return err
	}
	current[key] = value
	return s.persist(ctx, current)
}

// Unset preserves unrelated overrides and performs no write for an absent key.
func (s FileStore) Unset(ctx context.Context, key string) error {
	current, err := s.Read(ctx)
	if err != nil {
		return err
	}
	if _, exists := current[key]; !exists {
		return nil
	}
	delete(current, key)
	return s.persist(ctx, current)
}
