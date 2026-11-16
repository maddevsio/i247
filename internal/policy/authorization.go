package policy

import "github.com/maddevsio/i247/internal/fault"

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
func Authorize(_ RolePermissions, _ Selector, _ ...string) error {
	return fault.Refusal{Reason: "authorization adapter not implemented"}
}

// AuthorizeWriter additionally requires a released executing runtime or isolated
// fixture. The pinned stub refuses all writes until implementation is complete.
func AuthorizeWriter(_ RolePermissions, _ WriterRequest) error {
	return fault.Refusal{Reason: "writer authorization adapter not implemented"}
}
