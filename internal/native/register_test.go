package native

import (
	"testing"

	"github.com/maddevsio/i247/internal/command"
)

func TestRegistrationStaysUnready(t *testing.T) {
	registry := &command.Registry{}
	if err := RegisterCommands(registry); err != nil {
		t.Fatal(err)
	}
	if got := registry.Capabilities(); len(got) != 0 {
		t.Fatalf("incomplete slice advertised: %v", got)
	}
	if err := RegisterCommands(registry); err == nil {
		t.Fatal("duplicate registration accepted")
	}
}
