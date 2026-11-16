package testkit

import (
	"context"
	"io/fs"

	"github.com/maddevsio/i247/internal/ports"
)

// RuntimeFilesystemFuncs is a function-backed boundary fake, not an in-memory
// filesystem implementation. Set every operation the handler is allowed to use;
// an unexpected unconfigured operation fails immediately through its nil callback.
// Callbacks can use t.TempDir or return controlled failures at actual boundaries.
type RuntimeFilesystemFuncs struct {
	ReadFileFunc  func(path string) ([]byte, error)
	StatFunc      func(path string) (bool, error)
	WriteFileFunc func(path string, data []byte, mode fs.FileMode) error
	RenameFunc    func(from, to string) error
	MkdirFunc     func(path string, mode fs.FileMode) error
	MkdirAllFunc  func(path string, mode fs.FileMode) error
	MkdirTempFunc func(directory, pattern string) (string, error)
	RemoveFunc    func(path string) error
	RemoveAllFunc func(path string) error
	ReadDirFunc   func(path string) ([]fs.DirEntry, error)
	ReadlinkFunc  func(path string) (string, error)
	SymlinkFunc   func(target, path string) error
	LockFunc      func(ctx context.Context, path string) (ports.Unlock, error)
}

// ReadFile delegates to the test-owned callback.
func (f RuntimeFilesystemFuncs) ReadFile(path string) ([]byte, error) { return f.ReadFileFunc(path) }

// Stat delegates to the test-owned callback.
func (f RuntimeFilesystemFuncs) Stat(path string) (bool, error) { return f.StatFunc(path) }

// WriteFile delegates to the test-owned callback.
func (f RuntimeFilesystemFuncs) WriteFile(path string, data []byte, mode fs.FileMode) error {
	return f.WriteFileFunc(path, data, mode)
}

// Rename delegates to the test-owned callback.
func (f RuntimeFilesystemFuncs) Rename(from, to string) error { return f.RenameFunc(from, to) }

// Mkdir delegates to the test-owned callback.
func (f RuntimeFilesystemFuncs) Mkdir(path string, mode fs.FileMode) error {
	return f.MkdirFunc(path, mode)
}

// MkdirAll delegates to the test-owned callback.
func (f RuntimeFilesystemFuncs) MkdirAll(path string, mode fs.FileMode) error {
	return f.MkdirAllFunc(path, mode)
}

// MkdirTemp delegates to the test-owned callback.
func (f RuntimeFilesystemFuncs) MkdirTemp(directory, pattern string) (string, error) {
	return f.MkdirTempFunc(directory, pattern)
}

// Remove delegates to the test-owned callback.
func (f RuntimeFilesystemFuncs) Remove(path string) error { return f.RemoveFunc(path) }

// RemoveAll delegates to the test-owned callback.
func (f RuntimeFilesystemFuncs) RemoveAll(path string) error { return f.RemoveAllFunc(path) }

// ReadDir delegates to the test-owned callback.
func (f RuntimeFilesystemFuncs) ReadDir(path string) ([]fs.DirEntry, error) {
	return f.ReadDirFunc(path)
}

// Readlink delegates to the test-owned callback.
func (f RuntimeFilesystemFuncs) Readlink(path string) (string, error) { return f.ReadlinkFunc(path) }

// Symlink delegates to the test-owned callback.
func (f RuntimeFilesystemFuncs) Symlink(target, path string) error {
	return f.SymlinkFunc(target, path)
}

// Lock delegates to the test-owned callback.
func (f RuntimeFilesystemFuncs) Lock(ctx context.Context, path string) (ports.Unlock, error) {
	return f.LockFunc(ctx, path)
}
