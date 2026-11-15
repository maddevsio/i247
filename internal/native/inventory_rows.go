// Package native owns native GitHub metadata and reviewed request inventories.
package native

import (
	_ "embed"
	"encoding/json"
	"fmt"
)

//go:embed inventory.json
var inventoryData []byte

type inventoryRow struct {
	Verb                 string `json:"verb"`
	Fixture              string `json:"fixture"`
	Scenario             string `json:"scenario"`
	REST                 int    `json:"REST"`
	GraphQL              int    `json:"GraphQL"`
	CoreCost             int    `json:"coreCost"`
	CoreUnknown          bool   `json:"coreUnknown"`
	GraphqlCost          int    `json:"graphqlCost"`
	GraphqlUnknown       bool   `json:"graphqlUnknown"`
	EstimatedGraphqlCost int    `json:"estimatedGraphqlCost"`
	SecondaryCost        int    `json:"secondaryCost"`
	Writes               int    `json:"writes"`
	SequentialRounds     int    `json:"sequentialRounds,omitempty"`
}

// parseInventory decodes the bundled reviewed catalog, preserving row order.
func parseInventory(data []byte) ([]inventoryRow, error) {
	var rows []inventoryRow
	if err := json.Unmarshal(data, &rows); err != nil {
		return nil, fmt.Errorf("decode inventory catalog: %w", err)
	}
	return rows, nil
}
