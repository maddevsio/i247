package configstore

import (
	"encoding/json"
	"errors"
	"testing"
)

const minimalConfig = `version: 1
projects:
  example:
    root: .
    context: {}
profiles:
  default: {provider: claude, model: fixture, effort: medium}
roles:
  steward:
    profile: default
    permissions: [github.update, config.operational]
topology: {coordinator: steward}
`

type configFiles struct {
	data map[string][]byte
	err  error
}

func (f configFiles) Stat(path string) (bool, error)       { _, ok := f.data[path]; return ok, f.err }
func (f configFiles) ReadFile(path string) ([]byte, error) { return f.data[path], f.err }

func TestLoadNativeConfig(t *testing.T) {
	files := configFiles{data: map[string][]byte{"/repository/i247.yaml": []byte(minimalConfig)}}
	document, err := Load(files, "/repository/child", "")
	if err != nil {
		t.Fatal(err)
	}
	project := dictionary(dictionary(document.Data["projects"])["example"])
	if project["root"] != "/repository" {
		t.Fatal(project["root"])
	}
	values, err := document.Operational("example")
	if err != nil {
		t.Fatal(err)
	}
	if values["ci.runners"] != float64(1) || values["capacity.github.reserve"] != float64(1500) {
		t.Fatal(values)
	}
	if err := document.Authorize("steward", "actual-thread", "config.operational"); err != nil {
		t.Fatal(err)
	}
	if err := document.Authorize("steward", "", "config.operational"); err == nil {
		t.Fatal("blank identity authorized")
	}
	if _, err := document.Operational("missing"); err == nil {
		t.Fatal("unknown project accepted")
	}
	files.err = errors.New("filesystem unavailable")
	if _, err := Load(files, "/repository", ""); err == nil {
		t.Fatal("lost filesystem error")
	}
}

func TestConfigSchemaRefusals(t *testing.T) {
	var raw any
	if err := json.Unmarshal([]byte(`{"version":1}`), &raw); err != nil {
		t.Fatal(err)
	}
	for _, source := range []string{"invalid: [", "version: wrong", "version: 1\nunknown: true", minimalConfig + "unexpected: true\n"} {
		if _, err := Parse([]byte(source), Location{Root: "/repo"}); err == nil {
			t.Fatalf("accepted %q", source)
		}
	}
	document, err := Parse([]byte(minimalConfig), Location{Root: "/repo"})
	if err != nil {
		t.Fatal(err)
	}
	schema := projection{document: document, project: "example"}
	if err := schema.Validate(Values{"ci.runners": float64(0)}); err == nil {
		t.Fatal("invalid override accepted")
	}
	if err := schema.Validate(Values{"ci.runners": float64(3)}); err != nil {
		t.Fatal(err)
	}
	for _, change := range []func(map[string]any){
		func(d map[string]any) { d["roles"] = map[string]any{} },
		func(d map[string]any) { dictionary(d["roles"])["root"] = dictionary(d["roles"])["steward"] },
		func(d map[string]any) { dictionary(dictionary(d["roles"])["steward"])["profile"] = "missing" },
		func(d map[string]any) { dictionary(d["topology"])["coordinator"] = "missing" },
		func(d map[string]any) {
			dictionary(dictionary(d["roles"])["steward"])["permissions"] = []any{"work.submit"}
		},
	} {
		parsed, err := Parse([]byte(minimalConfig), Location{Root: "/repo"})
		if err != nil {
			t.Fatal(err)
		}
		change(parsed.Data)
		if err := validateReferences(parsed.Data); err == nil {
			t.Fatal("invalid cross-reference accepted")
		}
	}
}
