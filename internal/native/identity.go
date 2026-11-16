package native

import (
	"context"
	"fmt"
	"regexp"
	"strconv"
	"strings"

	"github.com/maddevsio/i247/internal/fault"
)

var relationURL = regexp.MustCompile(`^https://github\.com/([^/]+/[^/]+)/issues/([1-9][0-9]*)$`)

func relationTarget(reference Reference) (Target, error) {
	match := relationURL.FindStringSubmatch(reference.URL)
	if match == nil {
		return Target{}, fault.Refusal{Reason: "Native relation URL invalid"}
	}
	number, err := strconv.Atoi(match[2])
	if err != nil {
		return Target{}, fmt.Errorf("native relation number invalid: %w", err)
	}
	return Target{Repository: match[1], Number: number}, nil
}

// InRepository compares issue identity through the platform's permanent aliases.
func (client Client) InRepository(repository string, reference Reference) (bool, error) {
	match := relationURL.FindStringSubmatch(strings.ToLower(reference.URL))
	if match == nil || match[2] != strconv.Itoa(reference.Number) {
		return false, nil
	}
	observed, err := client.CanonicalRepository(match[1])
	if err != nil {
		return false, fmt.Errorf("native observed repository: %w", err)
	}
	expected, err := client.CanonicalRepository(repository)
	if err != nil {
		return false, fmt.Errorf("native expected repository: %w", err)
	}
	return strings.EqualFold(observed, expected), nil
}

// AssertIdentity refuses a projection of a different issue or repository.
func (client Client) AssertIdentity(repository string, number int, reference Reference) error {
	if reference.Number != number {
		return fault.Refusal{Reason: "Native issue identity mismatch"}
	}
	matches, err := client.InRepository(repository, reference)
	if err != nil {
		return err
	}
	if !matches {
		return fault.Refusal{Reason: "Native issue identity mismatch"}
	}
	return nil
}

// ResolveReference reads the exact referenced issue, then verifies its node identity.
func (client Client) ResolveReference(ctx context.Context, reference Reference) (Issue, error) {
	target, err := relationTarget(reference)
	if err != nil {
		return Issue{}, err
	}
	return resolveRelation(ctx, reference, func(ctx context.Context, _ Reference) (Issue, error) {
		return client.ReadIssue(ctx, target.Repository, target.Number)
	})
}
