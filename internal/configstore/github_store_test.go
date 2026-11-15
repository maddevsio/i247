package configstore

import (
	"context"
	"encoding/json"
	"errors"
	"reflect"
	"testing"
)

func TestVariableStoreExplicitRetry(t *testing.T) {
	calls := 0
	store := VariableStore{Repository: "example/repo", Allowed: Values{"ci.runners": 1}}
	store.Call = func(_ context.Context, args []string, input []byte) ([]byte, error) {
		calls++
		if len(input) == 0 {
			if !reflect.DeepEqual(args, []string{"api", "repos/example/repo/actions/variables", "--paginate", "--jq", ".variables[] | tojson"}) {
				t.Fatal(args)
			}
			return []byte(`{"name":"I247_CI_RUNNERS","value":"2"}`), nil
		}
		var body variable
		if err := json.Unmarshal(input, &body); err != nil {
			t.Fatal(err)
		}
		if body.Name != "I247_CI_RUNNERS" || body.Value != "3" || args[3] != "PATCH" {
			t.Fatalf("%+v %v", body, args)
		}
		if calls == 2 {
			return nil, errors.New("response lost")
		}
		return nil, nil
	}
	ctx := context.Background()
	for attempt := 0; attempt < 2; attempt++ {
		current, err := store.Read(ctx)
		if err != nil || current["ci.runners"] != float64(2) {
			t.Fatalf("%v %v", current, err)
		}
		err = store.Set(ctx, "ci.runners", 3, true)
		if (err != nil) != (attempt == 0) {
			t.Fatal(err)
		}
	}
	if calls != 4 {
		t.Fatalf("unexpected replay: %d calls", calls)
	}
}

func TestVariableStoreSelection(t *testing.T) {
	args := []string{"", "", "", ""}
	store := VariableStore{Repository: "example/repo", Allowed: Values{"ci.runners": 1}, Call: func(_ context.Context, a []string, _ []byte) ([]byte, error) {
		args = a
		return []byte(`{"name":"UNRELATED","value":"ignored"}`), nil
	}}
	ctx := context.Background()
	if values, err := store.Read(ctx); err != nil || len(values) != 0 {
		t.Fatalf("%v %v", values, err)
	}
	if err := store.Set(ctx, "ci.runners", 2, false); err != nil || args[3] != "POST" {
		t.Fatalf("%v %v", args, err)
	}
	if err := store.Unset(ctx, "ci.runners"); err != nil || args[3] != "DELETE" {
		t.Fatalf("%v %v", args, err)
	}
	for _, response := range []string{"invalid json", `{"name":"I247_ROOT","value":"bad"}`, `{"name":"I247_CI_RUNNERS","value":"[invalid"}`} {
		store.Call = func(context.Context, []string, []byte) ([]byte, error) { return []byte(response), nil }
		if _, err := store.Read(ctx); err == nil {
			t.Fatalf("accepted %s", response)
		}
	}
	store.Repository = ""
	if _, err := store.Read(ctx); err == nil {
		t.Fatal("missing repository accepted")
	}
}
