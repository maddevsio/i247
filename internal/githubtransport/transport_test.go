package githubtransport

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"testing"
	"time"

	"github.com/maddevsio/i247/internal/fault"
	"github.com/maddevsio/i247/internal/ports"
)

type process struct {
	exit       int
	err        error
	calls      int
	executable string
	payload    string
	result     *ports.ProcessResult
	request    ports.ProcessRequest
	response   string
	diagnostic string
	args       []string
}

func (p *process) Run(_ context.Context, request ports.ProcessRequest) ports.ProcessResult {
	p.calls++
	p.executable = request.Command
	p.args = append([]string{}, request.Arguments...)
	data, err := io.ReadAll(request.Stdin)
	if err != nil {
		return ports.ProcessResult{WaitError: fmt.Errorf("controlled process IO: %w", err)}
	}
	p.payload = string(data)
	result := ports.ProcessResult{ExitStatus: &p.exit, Stdout: []byte("response"), Stderr: []byte("private-token")}
	if p.response != "" {
		result.Stdout = []byte(p.response)
	}
	if p.diagnostic != "" {
		result.Stderr = []byte(p.diagnostic)
	}
	if p.err != nil {
		result.ExitStatus = nil
		result.WaitError = p.err
	}
	if p.result != nil {
		result = *p.result
	}
	p.request = request
	return result
}

type admission struct {
	err      error
	releases int
}

func (a *admission) Acquire(context.Context, bool) (func(), error) {
	return func() { a.releases++ }, a.err
}

type accounting struct {
	calls    int
	mutation bool
	exit     *int
}

func (a *accounting) Record(mutation bool, exit *int) { a.calls++; a.mutation, a.exit = mutation, exit }

func TestTransport(t *testing.T) {
	runner, admit, counts := &process{}, &admission{}, &accounting{}
	client := Client{Process: runner, Admission: admit, Accounting: counts, Timeout: time.Second}
	payload, err := json.Marshal(Request{Args: []string{"api", "user"}, Input: []byte("body")})
	if err != nil {
		t.Fatal(err)
	}
	response, err := client.Request(context.Background(), payload)
	if err != nil || string(response) != "response" || runner.executable != "gh" || runner.payload != "body" || counts.calls != 1 || admit.releases != 1 {
		t.Fatalf("%q %v %+v", response, err, counts)
	}
	if _, err := client.Request(context.Background(), []byte(`{"unknown":true}`)); err == nil {
		t.Fatal("accepted unknown payload")
	}
}

func TestTransportFailures(t *testing.T) {
	runner, admit, counts := &process{calls: 1}, &admission{}, &accounting{}
	client := Client{Process: runner, Admission: admit, Accounting: counts, Timeout: time.Second}
	admit.err = errors.New("admission refused")
	if _, err := client.Execute(context.Background(), Request{}); err == nil || runner.calls != 1 {
		t.Fatal("ran without admission")
	}
	admit.err = nil
	runner.exit = 1
	if _, err := client.Execute(context.Background(), Request{}); err == nil {
		t.Fatal("lost read failure")
	}
	_, err := client.Execute(context.Background(), Request{Mutation: true})
	var unknown fault.UnknownEffect
	if !errors.As(err, &unknown) || !counts.mutation {
		t.Fatalf("lost uncertain write: %v", err)
	}
	runner.err = errors.New("private-token")
	_, err = client.Execute(context.Background(), Request{Mutation: true})
	if !errors.As(err, &unknown) || counts.exit != nil || runner.calls != 4 {
		t.Fatalf("retried or lost uncertainty: %v", err)
	}
}

func TestRichProcessFailuresAreNotSuccessOrReplayed(t *testing.T) {
	for _, result := range []ports.ProcessResult{
		{},
		{Signal: "SIGTERM"},
		{KillReason: ports.KillTimeout},
		{KillReason: ports.KillCanceled},
		{KillReason: ports.KillOutputLimit, Truncated: true},
		{SpawnError: errors.New("spawn failed")},
	} {
		runner := &process{result: &result}
		counts := &accounting{}
		client := Client{Process: runner, Admission: &admission{}, Accounting: counts, Timeout: time.Second}
		_, err := client.Execute(context.Background(), Request{Mutation: true})
		var unknown fault.UnknownEffect
		if !errors.As(err, &unknown) || runner.calls != 1 || counts.exit != nil {
			t.Fatalf("invented result or replay: %+v %v", result, err)
		}
		if runner.request.Timeout != time.Second || runner.request.OutputLimit != 16*1024*1024 {
			t.Fatal("lost process bounds")
		}
	}
}
