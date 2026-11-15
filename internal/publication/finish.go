package publication

import (
	"context"
	"fmt"

	"github.com/maddevsio/i247/internal/fault"
	"github.com/maddevsio/i247/internal/ports"
)

// CanonicalStore owns domain validation, history policy and BODY projections.
// Save must preflight against before and return a verified canonical readback.
type CanonicalStore interface {
	Read(context.Context) (Record, error)
	Save(context.Context, Record, Record) (Record, error)
}

// Blocker retains a truthful readiness refusal and its recovery action.
type Blocker struct{ Criterion, Next string }

// Projection is the PR owner's verified observation.
type Projection struct {
	Published, Changed bool
	Head               string
	Blockers           []Blocker
}

// Projector belongs to the later PR slice; callbacks receive canonical state,
// never decide whether a receipt has been canonically recorded themselves.
type Projector interface {
	Publish(context.Context, int, string) (Projection, error)
	Confirm(context.Context, int, Projection, Record) (Projection, error)
	Label(context.Context, int, Projection) error
	CurrentHead(context.Context, int) (string, error)
}

// Result describes publication independently of delivery readiness.
type Result struct {
	Changed             bool
	Status              string
	Version             int
	URL, Head, RetryRef string
	Ready, Complete     bool
	Blockers            []Blocker
	Next                string
}

// Finisher coordinates canonical receipt confirmation with an injected clock.
// RequirementsHash is extracted from live requirements by the owning slice.
type Finisher struct {
	Store            CanonicalStore
	Projector        Projector
	Clock            ports.Clock
	RequirementsHash func(Record) string
}

func (f Finisher) save(ctx context.Context, before, state Record) (Record, error) {
	Touch(state, f.Clock.Now())
	saved, err := f.Store.Save(ctx, before, state)
	if err != nil {
		return nil, fmt.Errorf("save canonical publication: %w", err)
	}
	return saved, nil
}

func clone(state Record) Record {
	result := make(Record, len(state))
	for key, value := range state {
		result[key] = cloneValue(value)
	}
	return result
}

func cloneValue(value any) any {
	switch item := value.(type) {
	case map[string]any:
		return clone(item)
	case []any:
		result := make([]any, len(item))
		for i, entry := range item {
			result[i] = cloneValue(entry)
		}
		return result
	default:
		return value
	}
}

// Finish preserves the original receipt start and only marks command completion
// after successful projection confirmation. Retry uses the same id and candidate.
func (f Finisher) Finish(ctx context.Context, id string, changed, complete bool) (Result, error) {
	observed, err := f.Store.Read(ctx)
	if err != nil {
		return Result{}, fmt.Errorf("publication: %w", err)
	}
	state := clone(observed)
	receipt := Receipt(state, id)
	if receipt == nil {
		return Result{}, fault.Refusal{Reason: "Unknown retry receipt"}
	}
	result := Result{Changed: changed, Status: "recorded", Version: integer(state["version"]), URL: text(state["issue"])}
	if receipt["publication"] != nil {
		result, err = f.publish(ctx, observed, state, id, changed)
		if err != nil {
			return Result{}, f.failure(ctx, id, err)
		}
	}
	if !complete {
		return result, nil
	}
	observed, err = f.Store.Read(ctx)
	if err != nil {
		return Result{}, fmt.Errorf("publication: %w", err)
	}
	state = clone(observed)
	command := object(Receipt(state, id)["command"])
	if command == nil || command["finishedAt"] != nil {
		result.Version = integer(state["version"])
		return result, nil
	}
	now := f.Clock.Now()
	FinishCommand(Receipt(state, id), now, 0)
	Touch(state, now)
	saved, err := f.Store.Save(ctx, observed, state)
	if err != nil {
		return Result{}, fmt.Errorf("publication: %w", err)
	}
	result.Version = integer(saved["version"])
	return result, nil
}

func (f Finisher) publish(ctx context.Context, observed, state Record, id string, changed bool) (Result, error) {
	receipt := Receipt(state, id)
	publication := object(receipt["publication"])
	if object(state["requirements"])["hash"] != f.RequirementsHash(state) || object(state["assignment"])["workCycle"] != publication["workCycle"] {
		return Result{}, protocolError("Publication requirements/cycle are stale")
	}
	if publication["error"] != nil {
		publication["error"] = nil
		saved, err := f.save(ctx, observed, state)
		if err != nil {
			return Result{}, fmt.Errorf("publication: %w", err)
		}
		observed = saved
		state = clone(saved)
		publication = object(Receipt(state, id)["publication"])
	}
	projection, err := f.Projector.Publish(ctx, integer(publication["pr"]), text(publication["sha"]))
	if err != nil {
		return Result{}, fmt.Errorf("publication: %w", err)
	}
	if !projection.Published || projection.Head != text(publication["sha"]) {
		return Result{}, protocolError("Authorized candidate publication did not complete")
	}
	if publication["status"] != "published" || projection.Changed {
		publication["status"] = "published"
		publication["error"] = nil
		saved, err := f.save(ctx, observed, state)
		if err != nil {
			return Result{}, fmt.Errorf("publication: %w", err)
		}
		state = saved
		confirmed, err := f.Projector.Confirm(ctx, integer(publication["pr"]), projection, state)
		if err != nil {
			return Result{}, fmt.Errorf("publication: %w", err)
		}
		changed = changed || projection.Changed || confirmed.Changed
		projection = confirmed
		projection.Blockers = confirmedBlockers(projection.Blockers)
	}
	if err := f.Projector.Label(ctx, integer(publication["pr"]), projection); err != nil {
		return Result{}, fmt.Errorf("publication: %w", err)
	}
	ready := len(projection.Blockers) == 0
	return Result{Changed: changed, Status: "published", Version: integer(state["version"]), URL: text(state["issue"]), Head: projection.Head, RetryRef: id, Ready: ready, Complete: ready, Blockers: projection.Blockers, Next: joinedNext(projection.Blockers)}, nil
}

func (f Finisher) failure(ctx context.Context, id string, cause error) error {
	if rateLimited(cause) {
		return cause
	}
	reason := Error(cause)
	movedHead, err := f.retainFailure(ctx, id, reason)
	if err != nil {
		return err
	}
	if movedHead != "" {
		return fault.Refusal{Reason: fmt.Sprintf("Publication pending: %s; canonical result preserved; head moved to %s; wait for task-impl on it (task-status), then review that SHA", reason, movedHead)}
	}
	return fault.Refusal{Reason: fmt.Sprintf("Publication pending: %s; canonical result preserved. Retry the same command with requestId=%s; no new decision or cycle.", reason, id)}
}

func confirmedBlockers(blockers []Blocker) []Blocker {
	filtered := []Blocker{}
	for _, blocker := range blockers {
		if blocker.Criterion != "Incoming required table was missing/stale; truthful table now published" {
			filtered = append(filtered, blocker)
		}
	}
	return filtered
}

func (f Finisher) retainFailure(ctx context.Context, id, reason string) (string, error) {
	observed, err := f.Store.Read(ctx)
	if err != nil {
		return "", recoveryError(err)
	}
	state := clone(observed)
	pending := object(Receipt(state, id)["publication"])
	if pending == nil {
		return "", nil
	}
	movedHead := ""
	if Receipt(state, id)["tool"] == "github.decision" {
		head, err := f.Projector.CurrentHead(ctx, integer(pending["pr"]))
		if rateLimited(err) {
			return "", fmt.Errorf("observe publication head: %w", err)
		}
		if err == nil && head != text(pending["sha"]) {
			movedHead = head
		}
	}
	pending["status"] = "pending"
	pending["error"] = reason
	_, err = f.save(ctx, observed, state)
	return movedHead, recoveryError(err)
}

func recoveryError(err error) error {
	if rateLimited(err) {
		return err
	}
	return nil
}
