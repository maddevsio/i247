package publication

import (
	"context"
	"encoding/json"
	"errors"
	"reflect"
	"strings"
	"testing"

	"github.com/maddevsio/i247/internal/githubtransport"
)

var errTest = errors.New("test failure")

type wireStep struct {
	value string
	err   error
}
type wire struct {
	steps []wireStep
	calls []githubtransport.Request
}

func (w *wire) Request(_ context.Context, payload []byte) ([]byte, error) {
	var request githubtransport.Request
	if err := json.Unmarshal(payload, &request); err != nil {
		panic(err)
	}
	w.calls = append(w.calls, request)
	step := w.steps[0]
	w.steps = w.steps[1:]
	return []byte(step.value), step.err
}

type reservation struct {
	acquired, released int
	err                error
}

func (r *reservation) Acquire(context.Context, string, int) (func(), error) {
	r.acquired++
	if r.err != nil {
		return nil, r.err
	}
	return func() { r.released++ }, nil
}

func TestWriterReadback(t *testing.T) {
	transport := &wire{steps: []wireStep{{`{"body":"old","number":8}`, nil}, {`{}`, nil}, {`{"body":"new","number":8}`, nil}}}
	lock := &reservation{}
	writer := Writer{transport, lock}
	before := Record{"body": "old", "number": float64(8)}
	observed, err := writer.Write(context.Background(), "o/r", 8, before, "new")
	if err != nil || observed["body"] != "new" || lock.acquired != 1 || lock.released != 1 {
		t.Fatal(observed, err, lock)
	}
	if len(transport.calls) != 3 || !transport.calls[1].Mutation || string(transport.calls[1].Input) != `{"body":"new"}` {
		t.Fatal(transport.calls)
	}
	if !reflect.DeepEqual(transport.calls[1].Args, []string{"api", "repos/o/r/issues/8", "--method", "PATCH", "--input", "-"}) {
		t.Fatal(transport.calls)
	}
	transport.steps = []wireStep{{`{"body":null}`, nil}}
	if _, err := writer.Read(context.Background(), "o/r", 8); err != nil {
		t.Fatal(err)
	}
	// Payload is one argument-free JSON object; shell metacharacters stay data.
	transport.steps = []wireStep{{`{}`, nil}}
	body := "$(touch injected) `id` Привет"
	if _, err := writer.request(context.Background(), "endpoint", &body); err != nil {
		t.Fatal(err)
	}
}

func TestWriterFailures(t *testing.T) {
	cases := []struct {
		name      string
		steps     []wireStep
		lockError error
		body      string
		want      string
		released  int
	}{
		{"budget", nil, nil, strings.Repeat("x", 65537), "65536-byte", 0},
		{"reservation", nil, errTest, "new", "test failure", 0},
		{"preflight", []wireStep{{"", errTest}}, nil, "new", "test failure", 1},
		{"invalid response", []wireStep{{"{", nil}}, nil, "new", "unexpected", 1},
		{"concurrent write", []wireStep{{`{"body":"foreign"}`, nil}}, nil, "new", "Issue changed", 1},
		{"uncertain patch", []wireStep{{`{"body":"old"}`, nil}, {"", errTest}}, nil, "new", "test failure", 1},
		{"readback unavailable", []wireStep{{`{"body":"old"}`, nil}, {`{}`, nil}, {"", errTest}}, nil, "new", "unknown effect", 1},
		{"mismatch", []wireStep{{`{"body":"old"}`, nil}, {`{}`, nil}, {`{"body":"foreign"}`, nil}}, nil, "new", "BODY readback mismatch", 1},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			transport := &wire{steps: tc.steps}
			lock := &reservation{err: tc.lockError}
			writer := Writer{transport, lock}
			_, err := writer.Write(context.Background(), "o/r", 8, Record{"body": "old"}, tc.body)
			requireError(t, err, tc.want)
			if lock.released != tc.released || len(transport.steps) != 0 {
				t.Fatal(lock, transport.steps)
			}
		})
	}
	writer := Writer{}
	body := strings.Repeat("x", 65537)
	_, err := writer.request(context.Background(), "endpoint", &body)
	requireError(t, err, "65536-byte")
}
