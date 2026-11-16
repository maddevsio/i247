package publication

import (
	"context"
	"errors"
	"fmt"
	"testing"

	"github.com/maddevsio/i247/internal/githubtransport"
)

type quotaError struct{ limited bool }

func (q quotaError) Error() string     { return "quota unavailable" }
func (q quotaError) RateLimited() bool { return q.limited }

func TestRepositoryCompatibility(t *testing.T) {
	state := fixture()
	state["issue"] = "https://github.com/maddevsio/project-24-7/issues/8"
	body, err := ReplaceBodyState("human", state, DefaultMetadataBudget, nil)
	if err != nil {
		t.Fatal(err)
	}
	read, err := ReadBodyState(body, "https://github.com/maddevsio/i247/issues/8")
	if err != nil || read["issue"] != state["issue"] {
		t.Fatal(read, err)
	}
	for input, want := range map[string]string{
		"MADDEVSIO/project-24-7":                          "maddevsio/i247",
		"git@github.com:maddevsio/project-24-7.git":       "git@github.com:maddevsio/i247.git",
		"https://github.com/maddevsio/project-24-7-other": "https://github.com/maddevsio/project-24-7-other",
		"other/project-24-7":                              "other/project-24-7",
	} {
		if got := repositoryAlias(input); got != want {
			t.Fatalf("%s != %s", got, want)
		}
	}
}

func TestRateLimitRecovery(t *testing.T) {
	limit := githubtransport.RateLimit{Cause: errTest}
	for _, phase := range []string{"projection", "failure read", "failure save", "head observation"} {
		t.Run(phase, func(t *testing.T) {
			finisher, store, project := setupFinisher()
			project.publishError = errTest
			switch phase {
			case "projection":
				project.publishError = fmt.Errorf("transport: %w", limit)
			case "failure read":
				store.readErrors[2] = limit
			case "failure save":
				store.saveErrors[1] = limit
			case "head observation":
				mustReceipt(t, store.state)["tool"] = "github.decision"
				project.headError = limit
			}
			_, err := finisher.Finish(context.Background(), "request", false, true)
			var observed githubtransport.RateLimit
			if !errors.As(err, &observed) || !errors.Is(err, errTest) {
				t.Fatal(err)
			}
			if phase == "projection" && store.saves != 0 {
				t.Fatal("quota refusal persisted as publication failure")
			}
		})
	}
	if rateLimited(quotaError{false}) || rateLimited(nil) {
		t.Fatal("invented quota refusal")
	}
}
