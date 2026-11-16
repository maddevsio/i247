package testkit

import (
	"bytes"
	"context"
	"errors"
	"reflect"
	"testing"
	"time"

	"github.com/maddevsio/i247/internal/ports"
)

func TestProcessObservations(t *testing.T) {
	t.Parallel()
	status := 17
	spawn := errors.New("executable absent")
	wait := errors.New("wait interrupted")
	observations := []ports.ProcessResult{
		{ExitStatus: &status, Stdout: []byte("output"), Stderr: []byte("diagnostic"), KillReason: ports.KillNone},
		{Signal: "SIGKILL", Stdout: bytes.Repeat([]byte("x"), 32), Truncated: true, KillReason: ports.KillOutputLimit},
		{Signal: "SIGTERM", KillReason: ports.KillTimeout},
		{WaitError: wait, KillReason: ports.KillCanceled},
		{SpawnError: spawn},
	}
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	request := ports.ProcessRequest{
		Command: "i247", Arguments: []string{"verify"}, Directory: "/target",
		Environment: []string{"LANG=C"}, Stdin: bytes.NewBufferString("input"),
		Stdout: &bytes.Buffer{}, Stderr: &bytes.Buffer{}, Timeout: time.Second, OutputLimit: 32,
	}
	for _, observation := range observations {
		var process ports.Process = ProcessFunc(func(received context.Context, call ports.ProcessRequest) ports.ProcessResult {
			if received != ctx || !reflect.DeepEqual(call, request) {
				t.Fatal("process boundary changed invocation or bounds")
			}
			return observation
		})
		if got := process.Run(ctx, request); !reflect.DeepEqual(got, observation) {
			t.Fatalf("process boundary changed observation: %+v", got)
		}
	}
}
