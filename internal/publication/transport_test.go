package publication

import (
	"context"
	"errors"
	"io"
	"testing"
	"time"

	"github.com/maddevsio/i247/internal/githubtransport"
	"github.com/maddevsio/i247/internal/ports"
)

type scriptedProcess struct {
	calls    int
	input    []string
	commands []string
}

func (p *scriptedProcess) Run(_ context.Context, request ports.ProcessRequest) ports.ProcessResult {
	payload, err := io.ReadAll(request.Stdin)
	if err != nil {
		return ports.ProcessResult{SpawnError: err}
	}
	p.calls++
	p.commands = append(p.commands, request.Command)
	p.input = append(p.input, string(payload))
	body := `{"body":"old"}`
	if p.calls == 3 {
		body = `{"body":"$(touch INJECTED) Привет"}`
	}
	exit := 0
	return ports.ProcessResult{Stdout: []byte(body), ExitStatus: &exit}
}

type admission struct{ err error }

func (a admission) Acquire(context.Context, bool) (func(), error) {
	if a.err != nil {
		return nil, a.err
	}
	return func() {}, nil
}

type accounting struct{ writes, reads int }

func (a *accounting) Record(mutation bool, _ *int) {
	if mutation {
		a.writes++
	} else {
		a.reads++
	}
}

func TestWriterThroughPlatformProcess(t *testing.T) {
	process := &scriptedProcess{}
	account := &accounting{}
	transport := githubtransport.Client{Process: process, Admission: admission{}, Accounting: account, Timeout: time.Second}
	writer := Writer{Transport: transport, Reservation: &reservation{}}
	_, err := writer.Write(context.Background(), "o/r", 8, Record{"body": "old"}, "$(touch INJECTED) Привет")
	if err != nil {
		t.Fatal(err)
	}
	if account.writes != 1 || account.reads != 2 || process.calls != 3 {
		t.Fatal(account, process)
	}
	if process.input[1] != `{"body":"$(touch INJECTED) Привет"}` || process.commands[1] != "gh" {
		t.Fatal(process)
	}
}

func TestPlatformQuotaClassificationBeforeEffects(t *testing.T) {
	cause := errors.New("quota exhausted")
	transport := githubtransport.Client{Admission: admission{err: githubtransport.RateLimit{Cause: cause}}}
	lock := &reservation{}
	writer := Writer{Transport: transport, Reservation: lock}
	_, err := writer.Write(context.Background(), "o/r", 8, Record{"body": "old"}, "new")
	var classified githubtransport.RateLimit
	if !rateLimited(err) || !errors.As(err, &classified) || !errors.Is(err, cause) {
		t.Fatal(err)
	}
	if lock.acquired != 1 || lock.released != 1 {
		t.Fatal("quota refusal retained the writer reservation", lock)
	}
}
