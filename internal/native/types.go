package native

// Reference identifies one native GitHub issue independently of its task body.
type Reference struct {
	ID     string `json:"id"`
	Number int    `json:"number"`
	URL    string `json:"url"`
	State  string `json:"state"`
}

// Named is an organization-owned native definition.
type Named struct {
	ID   string `json:"id"`
	Name string `json:"name"`
}

// PageInfo retains completeness evidence for a native connection.
type PageInfo struct {
	HasNextPage bool    `json:"hasNextPage"`
	EndCursor   *string `json:"endCursor"`
}

// Connection retains both the received nodes and pagination evidence.
type Connection[T any] struct {
	Nodes    []T      `json:"nodes"`
	PageInfo PageInfo `json:"pageInfo"`
}

// FieldValue retains single-select identity rather than trusting display text.
type FieldValue struct {
	Typename string  `json:"__typename"`
	Field    *Named  `json:"field,omitempty"`
	OptionID *string `json:"optionId,omitempty"`
	Value    *string `json:"value,omitempty"`
}

// PriorityIssue is the narrow projection used by CI priority observations.
type PriorityIssue struct {
	Reference
	IssueFieldValues Connection[FieldValue] `json:"issueFieldValues"`
}

// Issue is the complete native metadata read by task and board consumers.
type Issue struct {
	PriorityIssue
	Parent    *Reference            `json:"parent"`
	IssueType *Named                `json:"issueType"`
	BlockedBy Connection[Reference] `json:"blockedBy"`
	Blocking  Connection[Reference] `json:"blocking"`
	SubIssues Connection[Reference] `json:"subIssues"`
}

// Catalog contains only the selected Priority field and enabled issue types.
type Catalog struct {
	Field PriorityField `json:"field"`
	Types []Named       `json:"types"`
}

// PriorityField binds allowed options to the organization field identity.
type PriorityField struct {
	ID      string  `json:"id"`
	Options []Named `json:"options"`
}

// Change distinguishes omission (preserve) from explicit nil (clear).
type Change[T any] struct {
	Set   bool
	Value *T
}

// Intent is the explicit native metadata delta requested by a task command.
type Intent struct {
	Priority  Change[string]
	Type      Change[string]
	Parent    Change[Reference]
	BlockedBy *[]Reference
	Blocking  *[]Reference
}

// Operation is one independently observable, retryable native transition.
type Operation struct {
	Kind  string  `json:"kind"`
	Issue string  `json:"issue"`
	From  *string `json:"from"`
	To    *string `json:"to"`
	Field string  `json:"field,omitempty"`
}

// Target binds a native node to its approved repository and issue number.
type Target struct {
	Repository string `json:"repository"`
	Number     int    `json:"number"`
}

// Plan is the immutable publication intent persisted before native writes.
type Plan struct {
	Version       int               `json:"version"`
	Repository    string            `json:"repository"`
	Revision      string            `json:"revision"`
	ConfigDigest  string            `json:"configDigest"`
	CatalogDigest string            `json:"catalogDigest"`
	Operations    []Operation       `json:"operations"`
	Targets       map[string]Target `json:"targets"`
	TargetOrder   []string          `json:"-"`
}

// Optional represents an observed value that may be absent (rather than unknown).
type Optional[T any] struct {
	Value   T
	Present bool
}
