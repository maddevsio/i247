package policy

import (
	"slices"
	"strings"

	"github.com/maddevsio/i247/internal/fault"
)

// Selector is trusted startup identity. Payload fields, cwd and sender tags must
// never supply or replace it. Empty or unknown selectors confer no permissions.
type Selector struct{ Role, Session string }

// RolePermissions is projected by composition from validated configstore roles.
// This avoids a sibling-platform import and keeps policy evaluation pure.
type RolePermissions map[string][]string

// WriterRequest combines required capabilities with observed executing-runtime
// evidence. TestFixture is permitted only at the existing isolated fixture seam.
type WriterRequest struct {
	Actor        Selector
	Capabilities []string
	Released     bool
	TestFixture  bool
}

// Authorize checks every required capability for a trusted selector. Callers
// must return its error before any external write; reading grants no authority.
func Authorize(roles RolePermissions, actor Selector, capabilities ...string) error {
	permissions, known := roles[actor.Role]
	if !known || strings.TrimSpace(actor.Session) == "" {
		reason := "Unknown role or empty session identity"
		if len(capabilities) > 0 {
			reason = "Forbidden: " + capabilities[0]
		}
		return fault.Refusal{Reason: reason}
	}
	for _, capability := range capabilities {
		if !slices.Contains(permissions, capability) {
			return fault.Refusal{Reason: "Forbidden: " + capability}
		}
	}
	return nil
}

// AuthorizeWriter additionally requires a released executing runtime or isolated
// fixture. Configuration and caller prose cannot establish runtime release state.
func AuthorizeWriter(roles RolePermissions, request WriterRequest) error {
	if len(request.Capabilities) == 0 {
		return fault.Refusal{Reason: "Writer requires an explicit capability"}
	}
	if err := Authorize(roles, request.Actor, request.Capabilities...); err != nil {
		return err
	}
	if !request.Released && !request.TestFixture {
		return fault.Refusal{Reason: "Live writes require a verified release"}
	}
	return nil
}
