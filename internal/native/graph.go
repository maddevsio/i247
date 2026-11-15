package native

import (
	"context"

	"github.com/maddevsio/i247/internal/fault"
)

// Resolver reads a relation by its validated public reference. Composition uses
// the same native reader as ordinary issue observations, with injected transport.
type Resolver func(context.Context, Reference) (Issue, error)

type graphState struct {
	issues map[string]Issue
	order  []string
}

func (g *graphState) add(issue Issue) {
	if _, exists := g.issues[issue.ID]; !exists {
		g.order = append(g.order, issue.ID)
	}
	g.issues[issue.ID] = issue
}

// Graph expands existing ancestry/prerequisites before checking proposed edges.
// Resolving existing edges prevents a new edge from closing an unseen cycle.
func Graph(ctx context.Context, initial []Issue, operations []Operation, resolve Resolver) ([]Issue, error) {
	graph := graphState{issues: map[string]Issue{}}
	for _, issue := range initial {
		graph.add(issue)
	}
	if err := graph.expand(ctx, resolve); err != nil {
		return nil, err
	}
	for _, operation := range operations {
		if _, exists := graph.issues[operation.Issue]; exists {
			continue
		}
		if err := graph.resolveOperation(ctx, operation, resolve); err != nil {
			return nil, err
		}
	}
	if err := graph.expand(ctx, resolve); err != nil {
		return nil, err
	}
	for _, operation := range operations {
		if operation.To != nil && (operation.Kind == "parent" || operation.Kind == "dependency") {
			if _, exists := graph.issues[*operation.To]; !exists {
				return nil, fault.Refusal{Reason: "Native operation target is unknown"}
			}
		}
	}
	for _, kind := range []string{"parent", "dependency"} {
		if err := rejectCycles(graph.edges(kind, operations), graph.order); err != nil {
			return nil, err
		}
	}
	result := make([]Issue, 0, len(graph.order))
	for _, id := range graph.order {
		result = append(result, graph.issues[id])
	}
	return result, nil
}

func (g *graphState) expand(ctx context.Context, resolve Resolver) error {
	for index := 0; index < len(g.order); index++ {
		issue := g.issues[g.order[index]]
		references := append([]Reference{}, issue.BlockedBy.Nodes...)
		if issue.Parent != nil {
			references = append(references, *issue.Parent)
		}
		for _, reference := range references {
			if _, exists := g.issues[reference.ID]; exists {
				continue
			}
			observed, err := resolveRelation(ctx, reference, resolve)
			if err != nil {
				return err
			}
			g.add(observed)
		}
	}
	return nil
}

func (g *graphState) resolveOperation(ctx context.Context, operation Operation, resolve Resolver) error {
	for _, id := range g.order {
		for _, reference := range g.issues[id].Blocking.Nodes {
			if reference.ID != operation.Issue {
				continue
			}
			observed, err := resolveRelation(ctx, reference, resolve)
			if err != nil {
				return err
			}
			g.add(observed)
			return nil
		}
	}
	return fault.Refusal{Reason: "Native operation refers to an unknown issue"}
}

func resolveRelation(ctx context.Context, reference Reference, resolve Resolver) (Issue, error) {
	issue, err := resolve(ctx, reference)
	if err != nil {
		return Issue{}, err
	}
	if issue.ID != reference.ID {
		return Issue{}, fault.Refusal{Reason: "Native relation identity mismatch"}
	}
	return issue, nil
}
