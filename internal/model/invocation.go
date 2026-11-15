// Package model owns runtime-independent values, without loading or execution.
package model

// Invocation preserves the caller's working directory and original arguments.
// Executable is the public PATH command, never an installation-relative path.
type Invocation struct {
	Executable string
	Directory  string
	Arguments  []string
}
