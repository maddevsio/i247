// Package githubtransport executes GitHub wire requests through controlled ports.
package githubtransport

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"time"

	"github.com/maddevsio/i247/internal/fault"
	"github.com/maddevsio/i247/internal/ports"
)

// Request is the JSON envelope accepted by Client.Request. Args are passed to gh
// without a shell. Mutation must come from the owning operation's descriptor.
type Request struct {
	Args     []string
	Input    []byte
	Mutation bool
}

// Admission reserves request capacity and returns a release function.
type Admission interface {
	Acquire(context.Context, bool) (func(), error)
}

// Accounting receives one observation per attempted process, including failures.
// A nil exit means execution was uncertain; no raw stderr crosses this boundary.
type Accounting interface {
	Record(mutation bool, exit *int)
}

// Client is invocation-scoped. Composition supplies process, admission and
// accounting independently; this package imports no sibling platform package.
type Client struct {
	Process     ports.Process
	Admission   Admission
	Accounting  Accounting
	Directory   string
	Environment []string
	Timeout     time.Duration
}

// Request implements ports.Transport. Writes are never automatically retried.
func (c Client) Request(ctx context.Context, payload []byte) ([]byte, error) {
	var request Request
	decoder := json.NewDecoder(bytes.NewReader(payload))
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(&request); err != nil {
		return nil, fault.Refusal{Reason: "invalid GitHub request envelope"}
	}
	return c.Execute(ctx, request)
}

// Execute returns stdout only; subprocess diagnostics remain private.
func (c Client) Execute(ctx context.Context, request Request) ([]byte, error) {
	release, err := c.Admission.Acquire(ctx, request.Mutation)
	if err != nil {
		return nil, fmt.Errorf("GitHub admission: %w", err)
	}
	defer release()
	bounded, cancel := context.WithTimeout(ctx, c.Timeout)
	defer cancel()
	var stdout, stderr bytes.Buffer
	exit, err := c.Process.Run(bounded, "gh", request.Args, c.Directory, c.Environment, bytes.NewReader(request.Input), &stdout, &stderr)
	if err != nil {
		c.Accounting.Record(request.Mutation, nil)
	} else {
		c.Accounting.Record(request.Mutation, &exit)
	}
	if err != nil || exit != 0 {
		cause := fmt.Errorf("GitHub request failed; observe outcome before explicitly retrying")
		if request.Mutation {
			return nil, fault.UnknownEffect{Cause: cause}
		}
		return nil, cause
	}
	return stdout.Bytes(), nil
}
