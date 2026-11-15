package main

import (
	"fmt"
	"os"
)

func main() {
	source, err := generate(os.DirFS("."))
	if err == nil {
		err = os.WriteFile("cmd/i247/registry_gen.go", source, 0o600)
	}
	if err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
}
