package native

import (
	"encoding/json"
	"os"
	"reflect"
	"strings"
	"testing"

	"github.com/maddevsio/i247/internal/testkit"
)

func TestMain(m *testing.M) { testkit.VerifyMain(m) }

func TestInventoryCatalogParity(t *testing.T) {
	data, err := os.ReadFile("../../src/github/github-inventory.json")
	if err != nil {
		t.Fatal(err)
	}
	var want []inventoryRow
	if err := json.Unmarshal(data, &want); err != nil {
		t.Fatal(err)
	}
	got, err := parseInventory(inventoryData)
	if err != nil {
		t.Fatal(err)
	}
	if !reflect.DeepEqual(got, want) {
		t.Fatal("reviewed inventory changed")
	}
	// Mutating a returned catalog cannot affect the next invocation.
	got[0].Verb = "changed"
	again, err := parseInventory(inventoryData)
	if err != nil {
		t.Fatal(err)
	}
	if !reflect.DeepEqual(again, want) {
		t.Fatal("inventory shared mutable state")
	}
}

func TestInventoryAccountingText(t *testing.T) {
	rows, err := parseInventory(inventoryData)
	if err != nil {
		t.Fatal(err)
	}
	text := inventoryText(rows)
	for _, line := range []string{
		"task-status | 2 | 1 | 2 | 1 (1) | 3 | assigned task status",
		"ci-dispatch | 5 | 0 | 4+unknown | 0 (0) | 9 | dispatch missing CI",
		"deliver | 16 | 7 | 16 | 4+unknown (5) | 43 | deliver with 3 peer PRs",
		"schedule | 0 | 0 | 0 | 0 (0) | 0 | schedule command digest",
		inventoryCaveat,
	} {
		if !strings.Contains(text, line+"\n") {
			t.Errorf("missing line %q", line)
		}
	}
	if got, want := strings.Count(text, "\n"), len(rows)+2; got != want {
		t.Fatalf("truncated catalog: %d lines, want %d", got, want)
	}
}

func TestInvalidInventoryCatalog(t *testing.T) {
	if _, err := parseInventory([]byte("{")); err == nil {
		t.Fatal("invalid catalog accepted")
	}
}
