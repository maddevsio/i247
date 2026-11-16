package publication

import (
	"fmt"
	"time"

	"github.com/maddevsio/i247/internal/fault"
)

// Actor is the trusted invocation identity, supplied by composition.
type Actor struct{ Role, SessionID string }

// RefuseUnfinishedCommand retains admission for foreign unfinished receipts.
func RefuseUnfinishedCommand(state Record, actor Actor, now time.Time) error {
	for _, item := range entries(state["requests"]) {
		receipt := object(item)
		command := object(receipt["command"])
		if command == nil || command["finishedAt"] != nil || object(receipt["publication"])["status"] == "superseded" {
			continue
		}
		stored := StoredCommand(state, receipt)
		if stored["role"] == actor.Role && stored["sessionId"] == actor.SessionID {
			continue
		}
		started := text(stored["startedAt"])
		timestamp, err := time.Parse(time.RFC3339, started)
		stale := ""
		if err == nil && now.Sub(timestamp) >= 30*time.Minute {
			stale = "; stale: " + text(stored["recovery"])
		}
		since := started
		if len(started) >= 16 {
			since = started[11:16]
		}
		return Busy{Refusal: fault.Refusal{Reason: fmt.Sprintf("wait for %s %s %s to finish since %s%s", stored["alias"], stored["verb"], receipt["id"], since, stale)}}
	}
	return nil
}

// RefusePendingPublication admits only the oldest pending same-request retry.
func RefusePendingPublication(state Record, requestID string, actor *Actor, now time.Time) error {
	var pending Record
	for _, item := range entries(state["requests"]) {
		receipt := object(item)
		if object(receipt["publication"])["status"] == "pending" {
			pending = receipt
			break
		}
	}
	if pending != nil && pending["id"] == requestID {
		return nil
	}
	if actor != nil {
		if err := RefuseUnfinishedCommand(state, *actor, now); err != nil {
			return err
		}
	}
	if pending == nil {
		return nil
	}
	owner := Owner(state, text(pending["id"]))
	return Busy{Refusal: fault.Refusal{Reason: fmt.Sprintf("Publication pending: requestId=%s; owner=%s/%s (%s) must retry the same command; wait for %s", pending["id"], owner["role"], owner["owner"], owner["sessionId"], pending["id"])}}
}

// Busy retains admission for pre-effect contention. Consumers may reobserve only
// this error after releasing their invocation locks; it never describes an
// uncertain external effect or authorizes publication retries with a new id.
type Busy struct{ fault.Refusal }

// AdmissionBusy is the structural classification used by the runtime consumer.
func (Busy) AdmissionBusy() bool { return true }

// Unwrap preserves refusal exit mapping through consumer-side wrappers.
func (b Busy) Unwrap() error { return b.Refusal }
