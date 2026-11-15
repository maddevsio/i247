package native

import (
	"strings"

	"github.com/maddevsio/i247/internal/fault"
)

// Dependency is one observed native prerequisite, retaining its public reference.
type Dependency struct {
	Number    int    `json:"number"`
	State     string `json:"state"`
	Reference string `json:"reference"`
	Satisfied bool   `json:"satisfied"`
}

// DependencySnapshot contains complete prerequisite evidence from a completed Issue.
type DependencySnapshot struct {
	Complete bool         `json:"complete"`
	Items    []Dependency `json:"items"`
}

// Dependencies projects a fully observed issue without reading its task body.
func Dependencies(issue Issue) DependencySnapshot {
	result := DependencySnapshot{Complete: true, Items: make([]Dependency, 0, len(issue.BlockedBy.Nodes))}
	for _, item := range issue.BlockedBy.Nodes {
		state := "open"
		if item.State == "CLOSED" {
			state = "closed"
		}
		result.Items = append(result.Items, Dependency{Number: item.Number, State: state, Reference: item.URL, Satisfied: item.State == "CLOSED"})
	}
	return result
}

// RequireIssueType refuses admission until native type metadata is present.
func RequireIssueType(issue Issue) (Named, error) {
	if issue.IssueType == nil {
		return Named{}, fault.Refusal{Reason: "Native issue type missing; migrate metadata or edit --type before admission"}
	}
	return *issue.IssueType, nil
}

// RequireDependencies admits only open, typed tasks whose prerequisites are closed.
func RequireDependencies(issue Issue) (DependencySnapshot, error) {
	if issue.State == "CLOSED" {
		return DependencySnapshot{}, fault.Refusal{Reason: "Only open native tasks may be admitted"}
	}
	if _, err := RequireIssueType(issue); err != nil {
		return DependencySnapshot{}, err
	}
	dependencies := Dependencies(issue)
	var open []string
	for _, item := range dependencies.Items {
		if !item.Satisfied {
			open = append(open, item.Reference)
		}
	}
	if len(open) > 0 {
		return DependencySnapshot{}, fault.Refusal{Reason: "Open native dependencies: " + strings.Join(open, ", ")}
	}
	return dependencies, nil
}
