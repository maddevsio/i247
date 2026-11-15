package native

import (
	"bytes"
	"context"
	"errors"
	"io"
	"strings"
	"testing"

	"github.com/maddevsio/i247/internal/command"
	"github.com/maddevsio/i247/internal/fault"
)

func TestInventoryHandlerOutput(t *testing.T) {
	for _, format := range []string{"text", "json"} {
		t.Run(format, func(t *testing.T) {
			var stdout, stderr bytes.Buffer
			request := command.Request{Directory: t.TempDir(), Arguments: []string{"github-inventory", "--format=" + format, "--config", "absent.yaml"}, Stdin: strings.NewReader(""), Stdout: &stdout, Stderr: &stderr}
			if err := inventoryHandler(inventoryData)(context.Background(), request); err != nil {
				t.Fatal(err)
			}
			want := string(inventoryData)
			if format == "text" {
				rows, err := parseInventory(inventoryData)
				if err != nil {
					t.Fatal(err)
				}
				want = inventoryText(rows)
			}
			if stdout.String() != want || stderr.Len() != 0 {
				t.Fatal("handler output differs from catalog projection")
			}
		})
	}
}

func TestInventoryHandlerRefusals(t *testing.T) {
	for _, args := range [][]string{nil, {"other"}, {"github-inventory", "--input", "-"}, {"github-inventory", "extra"}, {"github-inventory", "--format", "html"}, {"github-inventory", "--format"}} {
		request := command.Request{Arguments: args, Stdout: io.Discard, Stderr: io.Discard}
		if err := inventoryHandler(inventoryData)(context.Background(), request); fault.ExitCode(err) != 2 {
			t.Fatalf("args %v: %v", args, err)
		}
	}
}

func TestInventoryHandlerDefaultsAndFailures(t *testing.T) {
	request := command.Request{Arguments: []string{"github-inventory"}, Stdout: io.Discard}
	handler := inventoryHandler(inventoryData)
	if err := handler(context.Background(), request); err != nil {
		t.Fatal(err)
	}
	if err := inventoryHandler([]byte("{"))(context.Background(), request); err == nil {
		t.Fatal("catalog error lost")
	}
	request.Stdout = inventoryFailedWriter{}
	if err := handler(context.Background(), request); !errors.Is(err, io.ErrClosedPipe) {
		t.Fatalf("output failure lost: %v", err)
	}
}

type inventoryFailedWriter struct{}

func (inventoryFailedWriter) Write([]byte) (int, error) { return 0, io.ErrClosedPipe }
