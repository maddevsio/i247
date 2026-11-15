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
)

type process struct {
	exit       int
	err        error
	calls      int
	executable string
	payload    string
}

func (p *process) Run(_ context.Context, executable string, _ []string, _ string, _ []string, input io.Reader, output, stderr io.Writer) (int, error) {
	p.calls++
	p.executable = executable
	data, err := io.ReadAll(input)
	if err != nil {
		return 0, fmt.Errorf("controlled process IO: %w", err)
	}
	p.payload = string(data)
	if _, err := io.WriteString(output, "response"); err != nil {
		return 0, fmt.Errorf("controlled process IO: %w", err)
	}
	if _, err := io.WriteString(stderr, "private-token"); err != nil {
		return 0, fmt.Errorf("controlled process IO: %w", err)
	}
	return p.exit, p.err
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
