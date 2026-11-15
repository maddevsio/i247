package configstore

import (
	"context"
	"errors"
	"testing"
)

type schema struct{}

func (schema) Validate(values Values) error {
	if values["ci.runners"].(int) < 1 {
		return errors.New("invalid runners")
	}
	return nil
}

type memoryStore struct {
	writes int
	err    error
}

func (s *memoryStore) Read(context.Context) (Values, error)         { return nil, s.err }
func (s *memoryStore) Set(context.Context, string, any, bool) error { s.writes++; return s.err }
func (s *memoryStore) Unset(context.Context, string) error          { s.writes++; return s.err }

func TestOverlayAndChange(t *testing.T) {
	tracked := Values{"ci.runners": 1}
	current := Values{"ci.runners": 2}
	result, err := Overlay(tracked, current, "github-variables", schema{})
	if err != nil || result.Values["ci.runners"] != 2 || result.Sources["ci.runners"] != "github-variables" {
		t.Fatalf("%+v %v", result, err)
	}
	store := &memoryStore{}
	allow := func() error { return nil }
	ctx := context.Background()
	next, err := Change(ctx, store, tracked, current, "ci.runners", 3, false, allow, schema{})
	if err != nil || next["ci.runners"] != 3 || current["ci.runners"] != 2 {
		t.Fatalf("%v %v", next, err)
	}
	next, err = Change(ctx, store, tracked, current, "ci.runners", nil, true, allow, schema{})
	if err != nil || len(next) != 0 || store.writes != 2 {
		t.Fatalf("%v %v", next, err)
	}
	_, err = Change(ctx, store, tracked, Values{}, "ci.runners", nil, true, allow, schema{})
	if err != nil || store.writes != 2 {
		t.Fatal(err)
	}
}

func TestRefuseBeforeWrite(t *testing.T) {
	tracked, current := Values{"ci.runners": 1}, Values{"ci.runners": 2}
	store := &memoryStore{writes: 2}
	ctx := context.Background()
	allow := func() error { return nil }
	for _, test := range []struct {
		key       string
		value     any
		authorize func() error
	}{
		{"ci.runners", 0, allow}, {"invalid", 1, allow}, {"ci.runners", 1, func() error { return errors.New("unauthorized") }},
	} {
		if _, err := Change(ctx, store, tracked, current, test.key, test.value, false, test.authorize, schema{}); err == nil {
			t.Fatal("accepted invalid change")
		}
	}
	if store.writes != 2 {
		t.Fatal("wrote before validation")
	}
	store.err = errors.New("uncertain")
	for _, unset := range []bool{false, true} {
		if _, err := Change(ctx, store, tracked, current, "ci.runners", 2, unset, allow, schema{}); err == nil {
			t.Fatal("lost write error")
		}
	}
}

func TestUnknownStoreKey(t *testing.T) {
	if _, err := Overlay(Values{"ci.runners": 1}, Values{"unknown": true}, "store", schema{}); err == nil {
		t.Fatal("unknown store key accepted")
	}
}

func TestFirstOverrideWithEmptyStore(t *testing.T) {
	store := &memoryStore{}
	next, err := Change(context.Background(), store, Values{"ci.runners": 1}, nil, "ci.runners", 2, false, func() error { return nil }, schema{})
	if err != nil || next["ci.runners"] != 2 || store.writes != 1 {
		t.Fatalf("%v %v", next, err)
	}
}
