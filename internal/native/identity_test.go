package native

import (
	"context"
	"errors"
	"strings"
	"testing"
)

func TestNativeIdentityAndAliasBoundaries(t *testing.T) {
	client := scriptedClient(t)
	reference := observedNativeIssue().Reference
	reference.URL = "HTTPS://GITHUB.COM/MADDEVSIO/PROJECT-24-7/issues/1"
	client.CanonicalRepository = func(repository string) (string, error) {
		if repository == "maddevsio/project-24-7" {
			return "maddevsio/i247", nil
		}
		return repository, nil
	}
	if got, err := client.InRepository("maddevsio/i247", reference); err != nil || !got {
		t.Fatalf("alias identity: %v %v", got, err)
	}
	reference.URL = "https://github.com/maddevsio/i247/issues/2"
	if got, err := client.InRepository("maddevsio/i247", reference); err != nil || got {
		t.Fatalf("wrong number: %v %v", got, err)
	}
	reference.URL = "https://github.com/maddevsio/i247/pull/1"
	if got, err := client.InRepository("maddevsio/i247", reference); err != nil || got {
		t.Fatalf("wrong resource: %v %v", got, err)
	}
	reference = observedNativeIssue().Reference
	if err := client.AssertIdentity("foreign/repo", 1, reference); err == nil {
		t.Fatal("foreign identity admitted")
	}
	failure := errors.New("identity unavailable")
	client.CanonicalRepository = func(string) (string, error) { return "", failure }
	if err := client.AssertIdentity("maddevsio/i247", 1, reference); !errors.Is(err, failure) {
		t.Fatalf("observed identity error: %v", err)
	}
	calls := 0
	client.CanonicalRepository = func(value string) (string, error) {
		calls++
		if calls == 2 {
			return "", failure
		}
		return value, nil
	}
	if _, err := client.InRepository("maddevsio/i247", reference); !errors.Is(err, failure) {
		t.Fatalf("expected identity error: %v", err)
	}
}

func TestResolveNativeReference(t *testing.T) {
	reference := observedNativeIssue().Reference
	for _, address := range []string{"invalid", "https://github.com/maddevsio/i247/issues/" + strings.Repeat("9", 30)} {
		candidate := reference
		candidate.URL = address
		if _, err := scriptedClient(t).ResolveReference(context.Background(), candidate); err == nil {
			t.Fatal("invalid relation target admitted")
		}
	}
	failure := errors.New("read unavailable")
	client := scriptedClient(t, nativeStep{failure: failure})
	if _, err := client.ResolveReference(context.Background(), reference); !errors.Is(err, failure) {
		t.Fatal(err)
	}
	client = scriptedClient(t, issueStep(t, observedNativeIssue()))
	got, err := client.ResolveReference(context.Background(), reference)
	if err != nil || got.ID != reference.ID {
		t.Fatalf("reference read: %+v %v", got, err)
	}
	reference.ID = "other"
	client = scriptedClient(t, issueStep(t, observedNativeIssue()))
	if _, err := client.ResolveReference(context.Background(), reference); err == nil {
		t.Fatal("changed native identity admitted")
	}
}
