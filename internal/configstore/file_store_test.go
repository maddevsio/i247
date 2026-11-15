package configstore

import (
	"context"
	"errors"
	"io/fs"
	"testing"
)

type fileBackend struct {
	content                      []byte
	readErr, writeErr, ignoreErr error
	ignored                      bool
	writes                       int
}

func (b *fileBackend) ReadFile(string) ([]byte, error) { return b.content, b.readErr }
func (b *fileBackend) WriteAtomic(_ string, content []byte) error {
	b.writes++
	if b.writeErr == nil {
		b.content = content
	}
	return b.writeErr
}

func (b *fileBackend) Ignored(context.Context, string, string) (bool, error) {
	return b.ignored, b.ignoreErr
}

func TestFileStorePersistenceAndSafety(t *testing.T) {
	ctx := context.Background()
	backend := &fileBackend{readErr: fs.ErrNotExist}
	store := FileStore{Path: "/outside/overlay.yaml", Root: "/repo", Backend: backend}
	if values, err := store.Read(ctx); err != nil || len(values) != 0 {
		t.Fatalf("%v %v", values, err)
	}
	backend.readErr = nil
	backend.content = []byte("{}")
	if err := store.Set(ctx, "ci.runners", 3, false); err != nil {
		t.Fatal(err)
	}
	values, err := store.Read(ctx)
	if err != nil || values["ci.runners"] != float64(3) {
		t.Fatalf("%v %v", values, err)
	}
	if err := store.Unset(ctx, "ci.runners"); err != nil {
		t.Fatal(err)
	}
	if err := store.Unset(ctx, "missing"); err != nil || backend.writes != 2 {
		t.Fatal(err)
	}
	store.Path = "/repo/tracked.yaml"
	if _, err := store.Read(ctx); err == nil {
		t.Fatal("tracked store accepted")
	}
	store.Path = "/repo/.state/overlay.yaml"
	backend.ignored = true
	if _, err := store.Read(ctx); err != nil {
		t.Fatal(err)
	}
	backend.ignored = false
	if err := store.Set(ctx, "ci.runners", 2, false); err == nil {
		t.Fatal("nonignored store accepted")
	}
}

func TestFileStoreObservedFailures(t *testing.T) {
	ctx := context.Background()
	backend := &fileBackend{content: []byte("{}"), ignored: true}
	store := FileStore{Path: "/repo/.state/overlay.yaml", Root: "/repo", Backend: backend}
	backend.ignoreErr = errors.New("git unavailable")
	if _, err := store.Read(ctx); err == nil {
		t.Fatal("lost ignore failure")
	}
	backend.ignoreErr = nil
	backend.readErr = errors.New("permission denied")
	if err := store.Unset(ctx, "ci.runners"); err == nil {
		t.Fatal("lost read failure")
	}
	backend.readErr = nil
	for _, source := range []string{"[]", "[invalid"} {
		backend.content = []byte(source)
		if _, err := store.Read(ctx); err == nil {
			t.Fatal("invalid store accepted")
		}
	}
	backend.content = []byte("{}")
	backend.writeErr = errors.New("rename failed")
	if err := store.Set(ctx, "ci.runners", 2, false); err == nil {
		t.Fatal("lost persistence failure")
	}
}
