package publication

import (
	"errors"
	"regexp"
	"strings"
)

var (
	httpError    = regexp.MustCompile(`(?i)\bHTTP[ :]+([45]\d{2})\b`)
	safeError    = regexp.MustCompile(`^(BODY readback mismatch|Publication readback mismatch|PR facts changed before publication|Publication candidate SHA is stale|Issue changed before write|Publication requirements/cycle (?:are stale|changed)|Authorized candidate publication did not complete|Confirmed candidate changed)\b`)
	changedError = regexp.MustCompile(`^(?:PR facts changed before publication|Issue changed before write): ([a-z_, ]+); reconcile and explicitly retry$`)
)

// Error exposes only fixed safe diagnostic facts, never process text.
func Error(err error) string {
	for errors.Unwrap(err) != nil {
		err = errors.Unwrap(err)
	}
	detail := err.Error()
	if match := httpError.FindStringSubmatch(detail); match != nil {
		return "GitHub API error (HTTP " + match[1] + ")"
	}
	fact := safeError.FindStringSubmatch(detail)
	if fact == nil {
		return "Error: publication failed; no safe diagnostic fact available"
	}
	result := "Publication error: " + fact[1]
	changed := changedError.FindStringSubmatch(detail)
	if changed == nil {
		return result
	}
	names := []string{}
	allowed := ",head,body,draft,state,merged,merge_commit_sha,number,html_url,user,issue,checks,reviews,ci,issue metadata version,issue body,"
	for _, name := range strings.Split(changed[1], ", ") {
		if strings.Contains(allowed, ","+name+",") {
			names = append(names, name)
		}
	}
	if len(names) > 0 {
		result += ": " + strings.Join(names, ", ")
	}
	return result
}

type protocolError string

func (e protocolError) Error() string { return string(e) }
