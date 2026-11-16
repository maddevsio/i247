package githubtransport

import (
	"context"
	"errors"
	"strings"
	"testing"
	"time"
)

func TestRateLimitSurvivesTransportClassification(t *testing.T) {
	for _, test := range []struct {
		name, response, diagnostic string
		exit                       int
		mutation                   bool
	}{
		{"REST", `{"message":"API rate limit exceeded"}`, "", 1, false},
		{"REST write", "HTTP/2 403 Forbidden\r\nx-ratelimit-remaining: 0\r\n\r\n{}", "", 1, true},
		{"GraphQL", `{"errors":[{"type":"RATE_LIMITED","message":"private body"}]}`, "", 0, false},
		{"GraphQL mutation", `{"errors":[{"message":"secondary rate limit"}]}`, "", 1, true},
		{"stderr", "invalid", "HTTP 429 rate limit exceeded private-token", 1, true},
	} {
		t.Run(test.name, func(t *testing.T) {
			runner := &process{response: test.response, diagnostic: test.diagnostic, exit: test.exit}
			counts := &accounting{}
			client := Client{Process: runner, Admission: &admission{}, Accounting: counts, Timeout: time.Second}
			_, err := client.Execute(context.Background(), Request{Mutation: test.mutation})
			var classified interface{ RateLimited() bool }
			if !errors.As(err, &classified) || !classified.RateLimited() || runner.calls != 1 || counts.calls != 1 {
				t.Fatalf("rate classification/replay: %v", err)
			}
			if strings.Contains(err.Error(), "private") {
				t.Fatal("private response leaked")
			}
		})
	}
}

func TestRateEnvelopeSignals(t *testing.T) {
	for _, test := range []struct {
		response     string
		failed, want bool
	}{
		{"HTTP/2 429 Too Many Requests\n\n{}", false, true},
		{"HTTP/2 403 Forbidden\nretry-after: 5\n\n{}", true, true},
		{"HTTP/2 503 Unavailable\nretry-after: 5\n\n{}", true, false},
		{"HTTP/2 403 Forbidden\nx-ratelimit-remaining: 20\n\n{}", true, false},
		{`{"message":"API rate limit exceeded"}`, false, false},
		{`{"body":"API rate limit exceeded","errors":[{"type":"OTHER"}]}`, true, false},
		{"HTTP/2 301 Redirect\n\n{}\nHTTP/2 429 Too Many Requests\n\n{}", true, true},
	} {
		if got := isRateLimited([]byte(test.response), nil, test.failed); got != test.want {
			t.Fatalf("%q: %v", test.response, got)
		}
	}
}

func TestGraphQLKeepsRateLimitedErrorReachable(t *testing.T) {
	runner := &process{response: `{"errors":[{"type":"RATE_LIMITED"}]}`}
	client := Client{Process: runner, Admission: &admission{}, Accounting: &accounting{}, Timeout: time.Second}
	_, err := client.GraphQL(context.Background(), "mutation{write}", nil, true)
	var classified interface{ RateLimited() bool }
	if !errors.As(err, &classified) || !classified.RateLimited() || runner.calls != 1 {
		t.Fatal("GraphQL collapsed or replayed rate limit")
	}
}
