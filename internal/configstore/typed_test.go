package configstore

import (
	"errors"
	"testing"

	"github.com/maddevsio/i247/internal/fault"
)

func TestPinnedTypedReadDoesNotGuessConfig(t *testing.T) {
	config, err := Read(configFiles{}, "/missing", "override.yaml")
	var refusal fault.Refusal
	if !errors.As(err, &refusal) || config.Projects != nil {
		t.Fatal("unimplemented typed read returned configuration")
	}
}
