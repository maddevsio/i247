package githubtransport

import (
	"context"
	"encoding/json"
	"errors"
	"reflect"
	"testing"
	"time"

	"github.com/maddevsio/i247/internal/fault"
)

func TestGraphQLDataAndHeaders(t *testing.T) {
	for _, response := range []string{`{"data":{"value":1}}`, "HTTP/2.0 200 OK\r\nx-test: yes\r\n\r\n" + `{"data":{"value":1}}`, "HTTP/2.0 200 OK\nx-test: yes\n\n" + `{"data":{"value":1}}`} {
		runner := &process{response: response}
		client := Client{Process: runner, Admission: &admission{}, Accounting: &accounting{}, Timeout: time.Second}
		result, err := client.GraphQL(context.Background(), "query($id:String!){value(id:$id)}", map[string]any{"id": "node"}, false)
		if err != nil || string(result) != `{"value":1}` {
			t.Fatalf("%s %v", result, err)
		}
		expected := []string{"api", "graphql", "--include", "--method", "POST", "--input", "-"}
		if !reflect.DeepEqual(runner.args, expected) {
			t.Fatal(runner.args)
		}
		var payload struct {
			Query     string
			Variables map[string]any
		}
		if err := json.Unmarshal([]byte(runner.payload), &payload); err != nil {
			t.Fatal(err)
		}
		if payload.Variables["id"] != "node" {
			t.Fatal(payload)
		}
	}
}

func TestGraphQLFailuresDoNotReplay(t *testing.T) {
	runner := &process{}
	client := Client{Process: runner, Admission: &admission{}, Accounting: &accounting{}, Timeout: time.Second}
	for _, response := range []string{"invalid", "HTTP/2 200 OK", `{"data":null}`, `{}`, `{"errors":[{"message":"unavailable"}]}`} {
		runner.response = response
		if _, err := client.GraphQL(context.Background(), "query{value}", nil, false); err == nil {
			t.Fatalf("accepted %s", response)
		}
	}
	runner.response = `{"errors":[{"message":"failed mutation"}]}`
	_, err := client.GraphQL(context.Background(), "mutation{value}", nil, true)
	var unknown fault.UnknownEffect
	if !errors.As(err, &unknown) || runner.calls != 6 {
		t.Fatalf("retried or lost uncertainty: %d %v", runner.calls, err)
	}
	runner.err = errors.New("process failed")
	if _, err := client.GraphQL(context.Background(), "query{value}", nil, false); err == nil {
		t.Fatal("lost process error")
	}
	if _, err := client.GraphQL(context.Background(), "query{value}", map[string]any{"invalid": make(chan int)}, false); err == nil {
		t.Fatal("invalid variable accepted")
	}
	if runner.calls != 7 {
		t.Fatal("executed invalid variables")
	}
}
