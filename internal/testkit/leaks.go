package testkit

import (
	"testing"

	"go.uber.org/goleak"
)

// VerifyMain checks that the package's tests leave no background goroutines.
func VerifyMain(m *testing.M) { goleak.VerifyTestMain(m) }
