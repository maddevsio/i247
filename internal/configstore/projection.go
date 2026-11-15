package configstore

import (
	"encoding/json"
	"fmt"
	"strings"
)

type projection struct {
	document Document
	project  string
}

func (p projection) Validate(values Values) error {
	// A detached complete document lets schema checks see cross-field constraints.
	encoded, err := json.Marshal(p.document.Data)
	if err != nil {
		return fmt.Errorf("copy config projection: %w", err)
	}
	var data map[string]any
	if err := json.Unmarshal(encoded, &data); err != nil {
		return fmt.Errorf("decode config projection: %w", err)
	}
	project := dictionary(dictionary(data["projects"])[p.project])
	for key, value := range values {
		parts := strings.Split(key, ".")
		target := project
		for _, part := range parts[:len(parts)-1] {
			target = dictionary(target[part])
		}
		if target == nil {
			return problem(key, "missing operational parent")
		}
		target[parts[len(parts)-1]] = value
	}
	schema, err := readSchema()
	if err != nil {
		return err
	}
	if _, err := parseField(schema, data, "$"); err != nil {
		return err
	}
	if err := validateReferences(data); err != nil {
		return err
	}
	return validateSemantics(data)
}
