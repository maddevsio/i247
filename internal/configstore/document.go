package configstore

import (
	"encoding/json"
	"fmt"
	"maps"

	"go.yaml.in/yaml/v3"

	"github.com/maddevsio/i247/internal/ports"
)

// Document is a validated config snapshot. Config-specific DTOs stay in this
// package; downstream slices project their own typed values from Data.
type Document struct {
	Location Location
	Data     map[string]any
}

// ParseValue decodes YAML/JSON without exposing parser excerpts or credentials.
func ParseValue(source []byte) (any, error) {
	var input any
	if err := yaml.Unmarshal(source, &input); err != nil {
		return nil, problem("$", "Invalid YAML or JSON")
	}
	// Normalize YAML scalars to the same JSON value types used by schema metadata.
	encoded, err := json.Marshal(input)
	if err != nil {
		return nil, problem("$", "expected JSON-compatible YAML")
	}
	var value any
	if err := json.Unmarshal(encoded, &value); err != nil {
		return nil, fmt.Errorf("normalize config value: %w", err)
	}
	return value, nil
}

// Load discovers and reads tracked configuration through the filesystem port.
// Operational stores are applied separately, after schema validation.
func Load(fs ports.Filesystem, directory, override string) (Document, error) {
	location, err := Discover(fs, directory, override)
	if err != nil {
		return Document{}, err
	}
	source, err := fs.ReadFile(location.Path)
	if err != nil {
		return Document{}, fmt.Errorf("read configuration: %w", err)
	}
	return Parse(source, location)
}

// Parse validates a complete YAML document and resolves project roots.
func Parse(source []byte, location Location) (Document, error) {
	value, err := ParseValue(source)
	if err != nil {
		return Document{}, err
	}
	schema, err := readSchema()
	if err != nil {
		return Document{}, err
	}
	parsed, err := parseField(schema, value, "$")
	if err != nil {
		return Document{}, err
	}
	data := dictionary(parsed)
	if err := validateReferences(data); err != nil {
		return Document{}, err
	}
	mergePolicies(data, dictionary(value), schema)
	if err := validateSemantics(data); err != nil {
		return Document{}, err
	}
	for _, project := range dictionary(data["projects"]) {
		entry := dictionary(project)
		entry["root"] = location.ResolvePath(text(entry["root"]))
	}
	return Document{Location: location, Data: data}, nil
}

func mergePolicies(data, input map[string]any, schema field) {
	defaults := dictionary(dictionary(dictionary(schema["properties"])["policy"])["default"])
	policy := make(map[string]any, len(defaults))
	maps.Copy(policy, defaults)
	maps.Copy(policy, dictionary(input["policy"]))
	data["policy"] = policy
	for id, project := range dictionary(data["projects"]) {
		effective := maps.Clone(policy)
		raw := dictionary(dictionary(input["projects"])[id])
		maps.Copy(effective, dictionary(raw["policy"]))
		dictionary(project)["policy"] = effective
	}
}

// Operational derives eligible project fields from the embedded owning schema.
func (d Document) Operational(project string) (Values, error) {
	projects := dictionary(d.Data["projects"])
	entry, exists := projects[project]
	if !exists {
		return nil, problem("projects."+project, "Unknown project")
	}
	schema, err := readSchema()
	if err != nil {
		return nil, err
	}
	projectSchema := dictionary(dictionary(dictionary(schema["properties"])["projects"])["additionalProperties"])
	values := make(Values)
	visitOperational(projectSchema, entry, "", values)
	return values, nil
}

func visitOperational(schema field, value any, path string, values Values) {
	if schema["operational"] == true {
		values[path] = value
		return
	}
	properties := dictionary(schema["properties"])
	for key, child := range dictionary(value) {
		definition := dictionary(properties[key])
		if definition == nil {
			definition = dictionary(schema["additionalProperties"])
		}
		if definition == nil {
			continue
		}
		next := key
		if path != "" {
			next = path + "." + key
		}
		visitOperational(definition, child, next, values)
	}
}
