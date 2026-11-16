package configstore

import (
	"github.com/maddevsio/i247/internal/fault"
	"github.com/maddevsio/i247/internal/ports"
)

// Config is the typed handler-facing projection. Load/Document retain the full
// validated schema for fields that are not yet represented in this projection.
type Config struct {
	Location     Location           `json:"-"`
	Version      int                `json:"version"`
	Projects     map[string]Project `json:"projects"`
	Profiles     map[string]Profile `json:"profiles"`
	Roles        map[string]Role    `json:"roles"`
	Topology     Topology           `json:"topology"`
	HarnessSmoke []SmokeSelector    `json:"harnessSmoke"`
	Policy       map[string]any     `json:"policy"`
}

// Project supplies repository paths, verification settings and transport identity.
type Project struct {
	Root            string                  `json:"root"`
	Decisions       string                  `json:"decisions"`
	Language        string                  `json:"language"`
	Context         map[string]string       `json:"context"`
	Verification    map[string]Verification `json:"verification"`
	CI              CISettings              `json:"ci"`
	Operational     *StoreSettings          `json:"operational"`
	GitHubReadiness *Readiness              `json:"githubReadiness"`
	Policy          map[string]any          `json:"policy"`
}

// Verification names an allowed repository Make target and its timeout in ms.
type Verification struct {
	Target    string `json:"target"`
	TimeoutMs int    `json:"timeoutMs"`
}

// CISettings is the configured runner and local verification policy.
type CISettings struct {
	Runners            int    `json:"runners"`
	Precedence         string `json:"precedence"`
	StaleQueuedMinutes int    `json:"staleQueuedMinutes"`
	LocalCheck         string `json:"localCheck"`
}

// StoreSettings selects the operational store relative to the configuration root.
type StoreSettings struct {
	Driver string `json:"driver"`
	Path   string `json:"path"`
}

// Readiness exposes the repository identity needed by platform consumers.
type Readiness struct {
	Repository          string    `json:"repository"`
	BodyWriter          string    `json:"bodyWriter"`
	TestFixture         bool      `json:"testFixture"`
	RequiredChecks      []string  `json:"requiredChecks"`
	CISource            *CISource `json:"ciSource"`
	MetadataBudgetBytes int       `json:"metadataBudgetBytes"`
}

// CISource identifies the configured candidate workflow and required jobs.
type CISource struct {
	Repository   string   `json:"repository"`
	Workflow     string   `json:"workflow"`
	RequiredJobs []string `json:"requiredJobs"`
}

// Role binds trusted selectors to permissions and a launch profile.
type Role struct {
	Profile       string   `json:"profile"`
	Permissions   []string `json:"permissions"`
	Language      string   `json:"language"`
	AgentLanguage string   `json:"agentLanguage"`
	Human         string   `json:"human"`
	SenderTag     string   `json:"senderTag"`
}

// Profile preserves provider settings without inventing model or effort defaults.
type Profile struct {
	Provider string         `json:"provider"`
	Model    string         `json:"model"`
	Effort   string         `json:"effort"`
	Options  map[string]any `json:"options"`
}

// Topology supplies the coordinating role without hardcoded role-name authority.
type Topology struct {
	Coordinator string `json:"coordinator"`
}

// SmokeSelector contains existing read-only selectors for runtime verification.
type SmokeSelector struct {
	Project string `json:"project"`
	Config  string `json:"config"`
	Issue   int    `json:"issue"`
	PR      int    `json:"pr"`
}

// Read is the pinned typed-loading contract. Directory is the original absolute
// cwd; override selects --config, otherwise discovery walks upward for i247.yaml.
// Like Load, paths resolve from the selected configuration, never the binary.
// This stub refuses before I/O until the typed projection is implemented.
func Read(_ ports.Filesystem, _, _ string) (Config, error) {
	return Config{}, fault.Refusal{Reason: "typed config adapter not implemented"}
}
