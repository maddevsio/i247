package ports

import (
	"context"
	"io/fs"
)

// Unlock releases an acquired exclusive runtime lock. A crashed holder leaves
// its lock for explicit inspection/recovery; adapters must not steal it.
type Unlock func() error

// RuntimeFilesystem extends discovery with the TS runtime's file, activation
// symlink, temporary release directory and exclusive directory-lock operations.
// Mkdir is exclusive (an existing directory is an error); MkdirAll is recursive.
// Remove removes one entry and refuses absent/nonempty directories. RemoveAll
// recursively removes an entry and tolerates absence. Rename is the atomic
// same-filesystem activation boundary; adapters must not emulate it with copy.
// Paths remain relative to the invocation/config owner, never the installation.
type RuntimeFilesystem interface {
	Filesystem
	WriteFile(string, []byte, fs.FileMode) error
	Rename(string, string) error
	Mkdir(string, fs.FileMode) error
	MkdirAll(string, fs.FileMode) error
	MkdirTemp(string, string) (string, error)
	Remove(string) error
	RemoveAll(string) error
	ReadDir(string) ([]fs.DirEntry, error)
	Readlink(string) (string, error)
	Symlink(string, string) error
	Lock(context.Context, string) (Unlock, error)
}
