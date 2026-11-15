package native

import (
	"slices"

	"github.com/maddevsio/i247/internal/fault"
)

func (g *graphState) edges(kind string, operations []Operation) map[string][]string {
	edges := make(map[string][]string, len(g.order))
	for _, id := range g.order {
		issue := g.issues[id]
		edges[id] = []string{}
		if kind == "parent" {
			if issue.Parent != nil {
				edges[id] = append(edges[id], issue.Parent.ID)
			}
		} else {
			for _, reference := range issue.BlockedBy.Nodes {
				edges[id] = append(edges[id], reference.ID)
			}
		}
	}
	for _, operation := range operations {
		if operation.Kind != kind {
			continue
		}
		retained := slices.DeleteFunc(edges[operation.Issue], func(id string) bool { return operation.From != nil && id == *operation.From })
		if operation.To != nil {
			retained = append(retained, *operation.To)
		}
		edges[operation.Issue] = retained
	}
	return edges
}

func rejectCycles(edges map[string][]string, order []string) error {
	visiting := map[string]bool{}
	visited := map[string]bool{}
	var visit func(string) error
	visit = func(id string) error {
		if visiting[id] {
			return fault.Refusal{Reason: "Native plan contains a hierarchy/dependency cycle"}
		}
		if visited[id] {
			return nil
		}
		visiting[id] = true
		for _, next := range edges[id] {
			if err := visit(next); err != nil {
				return err
			}
		}
		delete(visiting, id)
		visited[id] = true
		return nil
	}
	for _, id := range order {
		if err := visit(id); err != nil {
			return err
		}
	}
	return nil
}
