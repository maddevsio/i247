package configstore

import (
	"bytes"
	"encoding/json"
	"fmt"
	"slices"
	"strings"
)

// ReferenceRow exposes the owning schema metadata without loading a repository.
type ReferenceRow struct{ Key, Type, Default, Operational, Description string }

type rawField map[string]json.RawMessage

func decodeRaw(source json.RawMessage) rawField {
	var value rawField
	// The caller supplies embedded, already validated JSON schema fragments.
	// Invalid JSON is handled by readSchema before reference traversal.
	if err := json.Unmarshal(source, &value); err != nil {
		return nil
	}
	return value
}

// Reference renders the complete config schema independently of config discovery.
func Reference(format string) (string, error) {
	if _, err := readSchema(); err != nil {
		return "", err
	}
	rows := make(map[string]ReferenceRow)
	visitReference(decodeRaw(schemaJSON), "", nil, true, rows)
	keys := make([]string, 0, len(rows))
	for key := range rows {
		keys = append(keys, key)
	}
	slices.SortFunc(keys, func(a, b string) int { return strings.Compare(referenceSortKey(a), referenceSortKey(b)) })
	headers := []string{"Key", "Type", "Default", "Operational", "Description"}
	const example = "https://github.com/maddevsio/i247/blob/main/examples/factory.yaml"
	if format == "md" || format == "markdown" {
		lines := []string{"[Example: examples/factory.yaml](" + example + ")", "", markdownLine(headers), markdownLine([]string{"---", "---", "---", "---", "---"})}
		for _, key := range keys {
			lines = append(lines, markdownLine(referenceCells(rows[key])))
		}
		return strings.Join(lines, "\n") + "\n", nil
	}
	lines := []string{"Example: examples/factory.yaml", strings.Join(headers, "\t")}
	for _, key := range keys {
		lines = append(lines, strings.Join(referenceCells(rows[key]), "\t"))
	}
	return strings.Join(lines, "\n") + "\n", nil
}

func referenceCells(row ReferenceRow) []string {
	return []string{row.Key, row.Type, row.Default, row.Operational, row.Description}
}

func referenceSortKey(key string) string {
	return strings.NewReplacer("_", "!", "-", "\"", ".", "#", "*", "$", "[", "{").Replace(key)
}

func markdownLine(cells []string) string {
	escaped := make([]string, len(cells))
	for index, cell := range cells {
		escaped[index] = strings.NewReplacer("|", "\\|", "\n", " ").Replace(cell)
	}
	return "| " + strings.Join(escaped, " | ") + " |"
}

func visitReference(schema rawField, key string, inherited json.RawMessage, required bool, rows map[string]ReferenceRow) {
	value := inherited
	if own, ok := schema["default"]; ok {
		value = own
	}
	if key != "" {
		if _, exists := rows[key]; !exists {
			rows[key] = referenceRow(schema, key, value, required)
		}
	}
	var properties map[string]json.RawMessage
	if err := json.Unmarshal(schema["properties"], &properties); err == nil {
		for name, child := range properties {
			next := name
			if key != "" {
				next = key + "." + name
			}
			visitReference(decodeRaw(child), next, decodeRaw(value)[name], rawContains(schema["required"], name), rows)
		}
	}
	if additional := schema["additionalProperties"]; len(additional) > 0 && additional[0] == '{' {
		visitReference(decodeRaw(additional), key+".*", nil, false, rows)
	}
	if items := schema["items"]; len(items) > 0 {
		visitReference(decodeRaw(items), key+"[]", nil, false, rows)
	}
	variants := schema["anyOf"]
	if len(variants) == 0 {
		variants = schema["oneOf"]
	}
	var alternatives []json.RawMessage
	if err := json.Unmarshal(variants, &alternatives); err == nil {
		for _, variant := range alternatives {
			visitReference(decodeRaw(variant), key, value, required, rows)
		}
	}
}

func rawContains(source json.RawMessage, value string) bool {
	var values []string
	if err := json.Unmarshal(source, &values); err != nil {
		return false
	}
	return slices.Contains(values, value)
}

func rawText(source json.RawMessage) string {
	var value string
	if err := json.Unmarshal(source, &value); err != nil {
		return ""
	}
	return value
}

func compactJSON(source json.RawMessage) string {
	if len(source) == 0 {
		return "—"
	}
	var compact bytes.Buffer
	if err := json.Compact(&compact, source); err != nil {
		return "—"
	}
	return compact.String()
}

func referenceRow(schema rawField, key string, value json.RawMessage, required bool) ReferenceRow {
	operational := "no"
	if string(schema["operational"]) == "true" {
		operational = "yes"
	}
	return ReferenceRow{Key: key, Type: referenceType(schema), Default: compactJSON(value), Operational: operational, Description: referenceDescription(schema, required)}
}

func referenceType(schema rawField) string {
	if kind := rawText(schema["type"]); kind != "" {
		return kind
	}
	var kinds []string
	if err := json.Unmarshal(schema["type"], &kinds); err == nil {
		return strings.Join(kinds, " | ")
	}
	variants := schema["anyOf"]
	if len(variants) == 0 {
		variants = schema["oneOf"]
	}
	var alternatives []json.RawMessage
	if err := json.Unmarshal(variants, &alternatives); err != nil {
		return "unknown"
	}
	for _, variant := range alternatives {
		kind := referenceType(decodeRaw(variant))
		if !slices.Contains(kinds, kind) {
			kinds = append(kinds, kind)
		}
	}
	return strings.Join(kinds, " | ")
}

func referenceDescription(schema rawField, required bool) string {
	if description := rawText(schema["description"]); description != "" {
		return strings.Join(strings.Fields(description), " ")
	}
	var parts []string
	for _, constraint := range []struct{ key, title string }{{"minimum", "Minimum"}, {"maximum", "Maximum"}, {"minLength", "Minimum length"}, {"maxLength", "Maximum length"}, {"minItems", "Minimum items"}, {"maxItems", "Maximum items"}} {
		if value, ok := schema[constraint.key]; ok {
			parts = append(parts, fmt.Sprintf("%s: %s.", constraint.title, compactJSON(value)))
		}
	}
	if options := schema["enum"]; len(options) > 0 {
		var values []json.RawMessage
		if err := json.Unmarshal(options, &values); err == nil {
			names := make([]string, len(values))
			for i, value := range values {
				names[i] = compactJSON(value)
			}
			parts = append(parts, "Allowed: "+strings.Join(names, ", ")+".")
		}
	}
	if constant, ok := schema["const"]; ok {
		parts = append(parts, "Must equal "+compactJSON(constant)+".")
	}
	if len(parts) > 0 {
		return strings.Join(parts, " ")
	}
	if required {
		return "Required configuration field."
	}
	return "Optional configuration field."
}
