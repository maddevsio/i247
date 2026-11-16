// Package output owns deterministic wire rendering without domain service imports.
package output

import (
	"encoding/json"
	"fmt"
	"html"
	"strings"
)

// Format is selected by channel composition, independently of transport.
type Format string

// Supported channel formats.
const (
	Compact      Format = "compact"
	Human        Format = "human"
	TelegramHTML Format = "telegram-html"
	JSON         Format = "json"
)

// Document carries two projections of the same already evaluated facts.
// Title and Lines are plain text; the HTML boundary escapes them once.
type Document struct {
	ID      string   `json:"id"`
	Title   string   `json:"title"`
	Compact string   `json:"compact"`
	Lines   []string `json:"lines"`
}

// Render never truncates identifiers, references or UTF-8 characters.
func Render(document Document, format Format) (string, error) {
	switch format {
	case Compact:
		return document.Compact, nil
	case Human, Text:
		return strings.Join(append([]string{document.Title}, document.Lines...), "\n"), nil
	case TelegramHTML:
		lines := []string{"<b>" + html.EscapeString(document.Title) + "</b>"}
		for _, line := range document.Lines {
			lines = append(lines, html.EscapeString(line))
		}
		return strings.Join(lines, "\n"), nil
	case JSON:
		encoded, err := json.Marshal(document)
		return string(encoded), err
	default:
		return "", fmt.Errorf("unsupported output format: %s", format)
	}
}
