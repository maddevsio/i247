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

type Blocker struct{ Criterion, Next string }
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
}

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
	return f.Store.Save(ctx, before, state)
}

func clone(state Record) Record {
	payload, _ := EncodeJSON(state)
	var result Record
	// Validated canonical JSON is the sole input to this private copy boundary.
	_ = decodeRecord(payload, &result)
	return result
}

// Finish preserves the original receipt start and only marks command completion
// after successful projection confirmation. Retry uses the same id and candidate.
func (f Finisher) Finish(ctx context.Context, id string, changed, complete bool) (Result, error) {
	observed, err := f.Store.Read(ctx)
	if err != nil {
		return Result{}, err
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
		return Result{}, err
	}
	state = clone(observed)
	FinishCommand(Receipt(state, id), f.Clock.Now(), 0)
	saved, err := f.save(ctx, observed, state)
	if err != nil {
		return Result{}, err
	}
	result.Version = integer(saved["version"])
	return result, nil
}

func (f Finisher) publish(ctx context.Context, observed, state Record, id string, changed bool) (Result, error) {
	receipt := Receipt(state, id)
	publication := object(receipt["publication"])
	if object(state["requirements"])["hash"] != f.RequirementsHash(state) || object(state["assignment"])["workCycle"] != publication["workCycle"] {
		return Result{}, fmt.Errorf("Publication requirements/cycle are stale")
	}
	if publication["error"] != nil {
		publication["error"] = nil
		saved, err := f.save(ctx, observed, state)
		if err != nil {
			return Result{}, err
		}
		observed = saved
	}
	projection, err := f.Projector.Publish(ctx, integer(publication["pr"]), text(publication["sha"]))
	if err != nil {
		return Result{}, err
	}
	if !projection.Published || projection.Head != text(publication["sha"]) {
		return Result{}, fmt.Errorf("Authorized candidate publication did not complete")
	}
	if publication["status"] != "published" || projection.Changed {
		publication["status"] = "published"
		publication["error"] = nil
		saved, err := f.save(ctx, observed, state)
		if err != nil {
			return Result{}, err
		}
		state = saved
		confirmed, err := f.Projector.Confirm(ctx, integer(publication["pr"]), projection, state)
		if err != nil {
			return Result{}, err
		}
		changed = changed || projection.Changed || confirmed.Changed
		projection = confirmed
		filtered := []Blocker{}
		for _, blocker := range projection.Blockers {
			if blocker.Criterion != "Incoming required table was missing/stale; truthful table now published" {
				filtered = append(filtered, blocker)
			}
		}
		projection.Blockers = filtered
	}
	if err := f.Projector.Label(ctx, integer(publication["pr"]), projection); err != nil {
		return Result{}, err
	}
	ready := len(projection.Blockers) == 0
	return Result{Changed: changed, Status: "published", Version: integer(state["version"]), URL: text(state["issue"]), Head: projection.Head, RetryRef: id, Ready: ready, Complete: ready, Blockers: projection.Blockers, Next: joinedNext(projection.Blockers)}, nil
}

func (f Finisher) failure(ctx context.Context, id string, cause error) error {
	reason := PublicationError(cause)
	observed, err := f.Store.Read(ctx)
	if err == nil {
		state := clone(observed)
		pending := object(Receipt(state, id)["publication"])
		if pending != nil {
			pending["status"] = "pending"
			pending["error"] = reason
			_, _ = f.save(ctx, observed, state)
		}
	}
	return fault.Refusal{Reason: fmt.Sprintf("Publication pending: %s; canonical result preserved. Retry the same command with requestId=%s; no new decision or cycle.", reason, id)}
}
