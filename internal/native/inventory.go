package native

import (
	"fmt"
	"strings"
)

const inventoryCaveat = "Counts are fixture scenarios, not universal maxima. Opaque CLI/pagination costs are lower bounds; child CLI budgets are separate."

// inventoryText renders observations without turning unavailable costs into zero.
func inventoryText(rows []inventoryRow) string {
	lines := []string{"verb | REST requests | GraphQL requests | core cost | GraphQL points (estimate) | secondary points | scenario"}
	for _, row := range rows {
		lines = append(lines, fmt.Sprintf("%s | %d | %d | %d%s | %d%s (%d) | %d | %s", row.Verb, row.REST, row.GraphQL,
			row.CoreCost, unknownCost(row.CoreUnknown), row.GraphqlCost, unknownCost(row.GraphqlUnknown), row.EstimatedGraphqlCost, row.SecondaryCost, row.Scenario))
	}
	return strings.Join(append(lines, inventoryCaveat), "\n") + "\n"
}

func unknownCost(unknown bool) string {
	if unknown {
		return "+unknown"
	}
	return ""
}
