// Package policy resolves declarative guidance from explicit configuration and
// delivery-time observations. It performs no I/O and grants no write authority.
package policy

import "time"

// Kind distinguishes advice, observations, tool projections and context.
type Kind string

// Registered unit kinds.
const (
	Rule    Kind = "rule"
	Sensor  Kind = "sensor"
	Check   Kind = "check"
	Context Kind = "context"
)

// Point describes where a unit is delivered.
type Point string

// Supported delivery points.
const (
	Briefing   Point = "briefing"
	Turn       Point = "turn"
	StageEntry Point = "stage-entry"
	Schedule   Point = "schedule"
	Event      Point = "event"
)

// Audience uses OR within a list and AND across supplied lists. Nil is unrestricted.
type Audience struct{ Roles, Stages, Verbs, Events []string }

// Delivery narrows a point to explicit verb, stage, schedule or event ids.
type Delivery struct {
	Point                            Point
	Verbs, Stages, Schedules, Events []string
}

// Param defines one strictly typed value, with either a config binding or a
// default/required declaration. Lists validate each element using Items.
type Param struct {
	Type       string
	Items      *Param
	Default    any
	Required   bool
	FromConfig string
	Min, Max   *float64
	Enum       []string
}

// Expiry is exactly one timestamp or an issue reference. Missing/stale issue
// observations retain advice with ExpiryUnknown; expiry never removes hard checks.
type Expiry struct {
	At    *time.Time
	Issue *Issue
}

// Issue is a repository-scoped expiry reference.
type Issue struct {
	Repository string
	Number     int
}

// IssueObservation is supplied by the caller with explicit freshness.
type IssueObservation struct {
	Closed bool
	Fresh  bool
}

// Evaluation preserves unknown and incomplete observations instead of zero values.
type Evaluation struct {
	ID               string
	Version          int
	State            string
	Facts            map[string]any
	References, Next []string
}

// RenderInput supplies channel settings without relying on host locale or clock.
type RenderInput struct {
	Evaluation                        Evaluation
	Params                            map[string]any
	Channel, Format, Locale, Timezone string
}

// Renderer projects the same evaluated facts for a channel.
type Renderer func(RenderInput) (string, error)

// Evaluator projects supplied facts without collecting or performing effects.
type Evaluator func(params map[string]any, facts map[string]any) (Evaluation, error)

// Unit is owned by one slice; callers register pure evaluation/render functions.
type Unit struct {
	ID, Owner                 string
	Version                   int
	Kind                      Kind
	Applies                   Audience
	Params                    map[string]Param
	Freshness, Reason         string
	Deliver                   []Delivery
	Disabled, Mandatory       bool
	Order                     int
	RendererID                string
	RendererVersion, MaxBytes int
	Render                    Renderer
	Evaluate                  Evaluator
	Until                     *Expiry
}

// Override pins a contract version and cannot replace kind, predicate or meaning.
type Override struct {
	Version int
	Enabled *bool
	Params  map[string]any
	Deliver []Delivery
}

// Consumer is the complete delivery tuple, including an injected clock instant.
type Consumer struct {
	Project, Role, Stage, Verb, Event, Schedule string
	Point                                       Point
	Channel, Format, Locale, Timezone           string
	BudgetBytes                                 int
	Now                                         time.Time
}

// Input contains one delivery pass's config and shared observation snapshot.
type Input struct {
	Consumer  Consumer
	Units     []Unit
	Overrides map[string]Override
	Config    map[string]any
	Facts     map[string]map[string]any
	Issues    map[Issue]IssueObservation
}

// Selected retains diagnostics even when another unit renders identical text.
type Selected struct {
	ID            string
	Version       int
	Points        []Point
	ExpiryUnknown bool
	Evaluation    Evaluation
	Text          string
}

// Result preserves selection and omission diagnostics alongside rendered text.
type Result struct {
	Selected []Selected
	Omitted  []string
	Text     string
}

// BudgetError reports the complete mandatory output size without truncation.
type BudgetError struct{ Required int }

func (e BudgetError) Error() string { return "budget-too-small" }
