package testkit

import (
	"context"
	"errors"
	"fmt"
	"io/fs"
	"reflect"
	"testing"

	"github.com/maddevsio/i247/internal/ports"
)

type filesystemCalls struct {
	seen    []string
	failure error
}

func (calls *filesystemCalls) record(operation string, values ...any) {
	calls.seen = append(calls.seen, fmt.Sprint(append([]any{operation, ":"}, values...)...))
}

func (calls *filesystemCalls) reject(operation string, values ...any) error {
	calls.record(operation, values...)
	return calls.failure
}

func writeFilesystem(calls *filesystemCalls) RuntimeFilesystemFuncs {
	return RuntimeFilesystemFuncs{
		WriteFileFunc: func(path string, data []byte, mode fs.FileMode) error {
			return calls.reject("write", path, string(data), mode)
		},
		RenameFunc:    func(from, to string) error { return calls.reject("rename", from, to) },
		MkdirFunc:     func(path string, mode fs.FileMode) error { return calls.reject("mkdir", path, mode) },
		MkdirAllFunc:  func(path string, mode fs.FileMode) error { return calls.reject("mkdir-all", path, mode) },
		RemoveFunc:    func(path string) error { return calls.reject("remove", path) },
		RemoveAllFunc: func(path string) error { return calls.reject("remove-all", path) },
		SymlinkFunc:   func(target, path string) error { return calls.reject("symlink", target, path) },
	}
}

func TestRuntimeWrites(t *testing.T) {
	t.Parallel()
	calls := &filesystemCalls{failure: errors.New("controlled write failure")}
	var files ports.RuntimeFilesystem = writeFilesystem(calls)
	operations := []func() error{
		func() error { return files.WriteFile("journal", []byte("body"), 0o600) },
		func() error { return files.Rename("pending", "current") },
		func() error { return files.Mkdir("lock", 0o700) },
		func() error { return files.MkdirAll("releases/bin", 0o755) },
		func() error { return files.Remove("pending") },
		func() error { return files.RemoveAll("failed-release") },
		func() error { return files.Symlink("release", "pending") },
	}
	for _, operation := range operations {
		if err := operation(); !errors.Is(err, calls.failure) {
			t.Fatalf("lost filesystem failure: %v", err)
		}
	}
	want := []string{"write:journalbody-rw-------", "rename:pendingcurrent", "mkdir:lock-rwx------", "mkdir-all:releases/bin-rwxr-xr-x", "remove:pending", "remove-all:failed-release", "symlink:releasepending"}
	requireFilesystemCalls(t, calls, want)
}

func TestRuntimeReadsAndRelease(t *testing.T) {
	t.Parallel()
	calls := &filesystemCalls{failure: errors.New("controlled boundary failure")}
	ctx := context.Background()
	files := readFilesystem(ctx, calls)
	data, readErr := files.ReadFile("journal")
	exists, statErr := files.Stat("current")
	directory, tempErr := files.MkdirTemp("releases", "release-")
	entries, dirErr := files.ReadDir("releases")
	target, linkErr := files.Readlink("current")
	unlock, lockErr := files.Lock(ctx, "lock")
	for _, err := range []error{readErr, statErr, tempErr, dirErr, linkErr, lockErr} {
		if err != nil {
			t.Fatal(err)
		}
	}
	if string(data) != "body" || !exists || directory != "release-1" || len(entries) != 0 || target != "release-1" {
		t.Fatal("filesystem result changed")
	}
	if err := unlock(); !errors.Is(err, calls.failure) {
		t.Fatalf("lost release failure: %v", err)
	}
	want := []string{"read:journal", "stat:current", "temp:releasesrelease-", "list:releases", "readlink:current", "lock:lock", "unlock:lock"}
	requireFilesystemCalls(t, calls, want)
}

func readFilesystem(expected context.Context, calls *filesystemCalls) RuntimeFilesystemFuncs {
	return RuntimeFilesystemFuncs{
		ReadFileFunc: func(path string) ([]byte, error) { calls.record("read", path); return []byte("body"), nil },
		StatFunc:     func(path string) (bool, error) { calls.record("stat", path); return true, nil },
		MkdirTempFunc: func(directory, pattern string) (string, error) {
			calls.record("temp", directory, pattern)
			return "release-1", nil
		},
		ReadDirFunc:  func(path string) ([]fs.DirEntry, error) { calls.record("list", path); return []fs.DirEntry{}, nil },
		ReadlinkFunc: func(path string) (string, error) { calls.record("readlink", path); return "release-1", nil },
		LockFunc: func(ctx context.Context, path string) (ports.Unlock, error) {
			if ctx != expected {
				return nil, errors.New("lock context changed")
			}
			calls.record("lock", path)
			return func() error { return calls.reject("unlock", path) }, nil
		},
	}
}

func requireFilesystemCalls(t *testing.T, calls *filesystemCalls, want []string) {
	t.Helper()
	if !reflect.DeepEqual(calls.seen, want) {
		t.Fatalf("filesystem arguments changed: %v", calls.seen)
	}
}
