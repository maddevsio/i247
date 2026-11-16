package githubtransport

import (
	"bytes"
	"encoding/json"
	"regexp"
	"strings"
)

var (
	retryHeader     = regexp.MustCompile(`(?i)\bretry-after:`)
	serverStatus    = regexp.MustCompile(`(?i)^HTTP[^\n]*\b5[0-9]{2}\b`)
	exhaustedStatus = regexp.MustCompile(`(?i)^HTTP[^\n]*\b(?:403|429)\b`)
	tooManyStatus   = regexp.MustCompile(`(?i)^HTTP[^\n]*\b429\b`)
	zeroRemaining   = regexp.MustCompile(`(?i)\bx-ratelimit-remaining:\s*0\b`)
	rateDiagnostic  = regexp.MustCompile(`(?i)rate.?limit|secondary`)
)

type errorEnvelope struct {
	Message string `json:"message"`
	Errors  []struct {
		Type    string `json:"type"`
		Message string `json:"message"`
	} `json:"errors"`
}

// Only transport headers, failed-process diagnostics and top-level GitHub error
// envelopes classify a rate limit. Issue-body prose must never become authority.
func isRateLimited(stdout, stderr []byte, failed bool) bool {
	header, body := responseParts(stdout)
	if tooManyStatus.Match(header) || exhaustedStatus.Match(header) && zeroRemaining.Match(header) {
		return true
	}
	if retryHeader.Match(header) && !serverStatus.Match(header) {
		return true
	}
	if failed && rateDiagnostic.Match(stderr) {
		return true
	}
	var envelope errorEnvelope
	if err := json.Unmarshal(body, &envelope); err != nil {
		return false
	}
	for _, item := range envelope.Errors {
		if item.Type == "RATE_LIMITED" || strings.Contains(strings.ToLower(item.Message), "secondary rate limit") {
			return true
		}
	}
	message := strings.ToLower(envelope.Message)
	return failed && (strings.Contains(message, "secondary rate limit") || strings.Contains(message, "api rate limit exceeded"))
}

func responseParts(raw []byte) ([]byte, []byte) {
	if index := bytes.LastIndex(raw, []byte("\nHTTP")); index >= 0 {
		raw = raw[index+1:]
	}
	if !bytes.HasPrefix(raw, []byte("HTTP")) {
		return nil, raw
	}
	for _, separator := range [][]byte{[]byte("\r\n\r\n"), []byte("\n\n")} {
		if index := bytes.Index(raw, separator); index >= 0 {
			return raw[:index], raw[index+len(separator):]
		}
	}
	return raw, nil
}
