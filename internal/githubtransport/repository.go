package githubtransport

import (
	"fmt"
	"regexp"
	"strings"
)

const (
	historicalRepository = "maddevsio/project-24-7"
	currentRepository    = "maddevsio/i247"
)

// repositoryAlias recognizes only the permanent own-repository rename. It keeps
// URL suffixes and unrelated repositories distinct and never rewrites stored prose.
func repositoryAlias(value string) string {
	prefix, rest := repositoryPrefix(value)
	if len(rest) < len(historicalRepository) || !strings.EqualFold(rest[:len(historicalRepository)], historicalRepository) {
		return value
	}
	suffix := rest[len(historicalRepository):]
	if suffix != "" && !strings.HasPrefix(suffix, "/") && !strings.EqualFold(suffix, ".git") {
		return value
	}
	return prefix + currentRepository + suffix
}

var repositorySlug = regexp.MustCompile(`^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$`)

// CanonicalRepository returns a lowercase owner/repository from a slug or GitHub
// clone URL, unifying the permanent alias. Resource URLs are not repository ids.
func CanonicalRepository(value string) (string, error) {
	_, slug := repositoryPrefix(strings.TrimSpace(value))
	if len(slug) > 4 && strings.EqualFold(slug[len(slug)-4:], ".git") {
		slug = slug[:len(slug)-4]
	}
	if !repositorySlug.MatchString(slug) {
		return "", fmt.Errorf("invalid GitHub repository identity")
	}
	return strings.ToLower(repositoryAlias(slug)), nil
}

func repositoryPrefix(value string) (string, string) {
	for _, prefix := range []string{"https://github.com/", "git@github.com:"} {
		if len(value) >= len(prefix) && strings.EqualFold(value[:len(prefix)], prefix) {
			return value[:len(prefix)], value[len(prefix):]
		}
	}
	return "", value
}
