package main

import (
	"bytes"
	"errors"
	"testing"

	"github.com/maddevsio/i247/internal/fault"
)

type brokenWriter struct{}

func (brokenWriter) Write([]byte) (int, error) { return 0, errors.New("closed output") }

func TestRun(t *testing.T) {
	t.Parallel()
	var output bytes.Buffer
	if err := run([]string{"--capabilities"}, &output); err != nil {
		t.Fatal(err)
	}
	if output.String() != "[]\n" {
		t.Fatalf("incomplete capabilities: %s", &output)
	}
	if err := run([]string{"--capabilities"}, brokenWriter{}); err == nil {
		t.Fatal("lost output failure")
	}
	if got := fault.ExitCode(run([]string{"command-help"}, &output)); got != 2 {
		t.Fatalf("unready verb exit: %d", got)
	}
}
