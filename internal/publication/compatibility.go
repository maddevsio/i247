package publication

import (
	"errors"
	"regexp"
)

var legacyRepository = regexp.MustCompile(`(?i)^(https://github\.com/|git@github\.com:)?maddevsio/project-24-7(/|\.git$|$)`)

func repositoryAlias(value string) string {
	return legacyRepository.ReplaceAllString(value, "${1}maddevsio/i247${2}")
}

// RateLimit is the transport classification retained across wrapped errors.
// Adapters implement this marker on primary/secondary quota refusals; publication
// must propagate them before any pending-error persistence or sanitization.
type RateLimit interface {
	error
	RateLimited() bool
}

func rateLimited(err error) bool {
	var limit RateLimit
	return errors.As(err, &limit) && limit.RateLimited()
}
