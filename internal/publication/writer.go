package publication

import (
	"context"
	"encoding/json"
	"fmt"
	"reflect"

	"github.com/maddevsio/i247/internal/fault"
	"github.com/maddevsio/i247/internal/githubtransport"
	"github.com/maddevsio/i247/internal/ports"
)

// Reservation serializes one issue across cooperating writers. Composition owns
// the host-wide lock adapter; release must run on every outcome, before retries.
type Reservation interface {
	Acquire(context.Context, string, int) (func(), error)
}

// Writer preflights the complete observed issue immediately before PATCH and
// verifies exact BODY readback. It never retries an uncertain external effect.
type Writer struct {
	Transport   ports.Transport
	Reservation Reservation
}

func (w Writer) request(ctx context.Context, endpoint string, body *string) (Record, error) {
	request := githubtransport.Request{Args: []string{"api", endpoint}}
	if body != nil {
		if err := AssertBodyBudget(*body); err != nil {
			return nil, fmt.Errorf("publication: %w", err)
		}
		request.Args = append(request.Args, "--method", "PATCH", "--input", "-")
		request.Mutation = true
		request.Input, _ = EncodeJSON(Record{"body": *body})
	}
	envelope, _ := json.Marshal(request)
	payload, err := w.Transport.Request(ctx, envelope)
	if err != nil {
		return nil, fmt.Errorf("publication: %w", err)
	}
	return decodeObject(payload)
}

// Read observes the issue without acquiring a write reservation.
func (w Writer) Read(ctx context.Context, repository string, issue int) (Record, error) {
	return w.request(ctx, fmt.Sprintf("repos/%s/issues/%d", repository, issue), nil)
}

// Write returns the verified readback, allowing callers to reuse that observation.
func (w Writer) Write(ctx context.Context, repository string, issue int, before Record, body string) (Record, error) {
	if err := AssertBodyBudget(body); err != nil {
		return nil, fmt.Errorf("publication: %w", err)
	}
	release, err := w.Reservation.Acquire(ctx, repository, issue)
	if err != nil {
		return nil, fmt.Errorf("publication: %w", err)
	}
	defer release()
	endpoint := fmt.Sprintf("repos/%s/issues/%d", repository, issue)
	preflight, err := w.request(ctx, endpoint, nil)
	if err != nil {
		return nil, fmt.Errorf("publication: %w", err)
	}
	if !reflect.DeepEqual(preflight, before) {
		return nil, fault.Refusal{Reason: "Issue changed before write: issue body; reconcile and explicitly retry"}
	}
	if _, err := w.request(ctx, endpoint, &body); err != nil {
		return nil, fmt.Errorf("publication: %w", err)
	}
	readback, err := w.request(ctx, endpoint, nil)
	if err != nil {
		return nil, fault.UnknownEffect{Cause: err}
	}
	if readback["body"] != body {
		return nil, fault.UnknownEffect{Cause: fmt.Errorf("BODY readback mismatch; outcome uncertain, inspect before explicit retry")}
	}
	return readback, nil
}
