package native

import (
	"bytes"
	"encoding/json"
	"errors"
	"io/fs"
	"os"
	"reflect"
	"strings"
	"testing"

	"github.com/maddevsio/i247/internal/ports"
)

type planFiles struct {
	ports.RuntimeFilesystem
	files                             map[string][]byte
	mkdirError, writeError, readError error
	modes                             []fs.FileMode
	flushed                           bool
}

func (files *planFiles) ReadFile(path string) ([]byte, error) {
	if files.readError != nil {
		return nil, files.readError
	}
	data, exists := files.files[path]
	if !exists {
		return nil, fs.ErrNotExist
	}
	return bytes.Clone(data), nil
}

func (files *planFiles) MkdirAll(_ string, mode fs.FileMode) error {
	files.modes = append(files.modes, mode)
	return files.mkdirError
}

func (files *planFiles) WriteExclusive(path string, data []byte, mode fs.FileMode, flush bool) error {
	files.modes = append(files.modes, mode)
	files.flushed = flush
	if files.writeError != nil {
		return files.writeError
	}
	if _, exists := files.files[path]; exists {
		return fs.ErrExist
	}
	files.files[path] = bytes.Clone(data)
	return nil
}

func planStoreGolden(t *testing.T) (Plan, string, []byte) {
	t.Helper()
	data, err := os.ReadFile("testdata/plan-store.json")
	if err != nil {
		t.Fatal(err)
	}
	var document struct {
		Manifest Plan
		Digest   string
	}
	if err := json.Unmarshal(data, &document); err != nil {
		t.Fatal(err)
	}
	document.Manifest.TargetOrder = []string{"B", "A"}
	return document.Manifest, document.Digest, data
}

func TestNativePlanPersistenceGoldenAndRetry(t *testing.T) {
	plan, wantDigest, wantFile := planStoreGolden(t)
	files := &planFiles{files: map[string][]byte{}}
	store := PlanStore{Files: files}
	digest, err := store.Save("intent/plan.json", plan)
	if err != nil || digest != wantDigest {
		t.Fatalf("save: %s %v", digest, err)
	}
	if !bytes.Equal(files.files["intent/plan.json"], wantFile) {
		t.Fatalf("TS persisted JSON mismatch:\n%s", files.files["intent/plan.json"])
	}
	if !reflect.DeepEqual(files.modes, []fs.FileMode{0o777, 0o600}) || !files.flushed {
		t.Fatalf("unsafe persistence boundary: %+v", files)
	}
	loaded, err := store.Load("intent/plan.json", digest)
	if err != nil || !reflect.DeepEqual(loaded, plan) {
		t.Fatalf("load: %+v %v", loaded, err)
	}
	if retry, err := store.Save("intent/plan.json", plan); err != nil || retry != digest {
		t.Fatalf("retry: %s %v", retry, err)
	}
	changed := plan
	changed.ConfigDigest = "changed"
	if _, err := store.Save("intent/plan.json", changed); err == nil {
		t.Fatal("retry replaced approved intent")
	}
	if !bytes.Equal(files.files["intent/plan.json"], wantFile) {
		t.Fatal("approved intent overwritten")
	}
}

func TestNativePlanPersistenceErrors(t *testing.T) {
	plan, _, data := planStoreGolden(t)
	failure := errors.New("filesystem unavailable")
	for _, files := range []*planFiles{{mkdirError: failure}, {writeError: failure}} {
		if _, err := (PlanStore{Files: files}).Save("plan.json", plan); !errors.Is(err, failure) {
			t.Fatalf("write failure lost: %v", err)
		}
	}
	files := &planFiles{files: map[string][]byte{"plan.json": data}, readError: failure}
	if _, err := (PlanStore{Files: files}).Load("plan.json", "expected"); !errors.Is(err, failure) {
		t.Fatalf("read failure lost: %v", err)
	}
	files.readError = nil
	if _, err := (PlanStore{Files: files}).Load("absent", "expected"); !errors.Is(err, fs.ErrNotExist) {
		t.Fatalf("missing file: %v", err)
	}
	plan.Version = 2
	if _, err := (PlanStore{Files: files}).Save("plan.json", plan); err == nil {
		t.Fatal("invalid plan saved")
	}
	if len(files.modes) != 0 {
		t.Fatal("invalid plan touched filesystem")
	}
}

func TestNativePlanReadbackRefusals(t *testing.T) {
	_, digest, data := planStoreGolden(t)
	for _, content := range [][]byte{
		[]byte(`{`), []byte(`{}`), []byte(`{"manifest":{}}`),
		bytes.Replace(data, []byte(digest), []byte("different"), 1),
		bytes.Replace(data, []byte(`"config"`), []byte(`"changed"`), 1),
	} {
		files := &planFiles{files: map[string][]byte{"plan.json": content}}
		if _, err := (PlanStore{Files: files}).Load("plan.json", digest); err == nil {
			t.Fatalf("invalid readback accepted: %s", content)
		}
	}
	// Schema normalization strips unknown properties but retains target insertion order.
	withExtra := bytes.Replace(data, []byte(`"configDigest": "config"`), []byte(`"ignored":true,"configDigest": "config"`), 1)
	if _, err := (PlanStore{Files: &planFiles{files: map[string][]byte{"plan.json": withExtra}}}).Load("plan.json", digest); err != nil {
		t.Fatalf("unknown property normalization: %v", err)
	}
}

func TestNativePlanValidation(t *testing.T) {
	plan, _, _ := planStoreGolden(t)
	for _, change := range []func(*Plan){
		func(p *Plan) { p.Version = 0 }, func(p *Plan) { p.Revision = "not-a-sha" }, func(p *Plan) { p.Operations = nil }, func(p *Plan) { p.Targets = nil },

		func(p *Plan) { p.Targets = map[string]Target{"B": {Number: 0}} },
		func(p *Plan) { p.TargetOrder = []string{"absent"} }, func(p *Plan) { p.TargetOrder = []string{"A", "A"} },
	} {
		candidate := plan
		change(&candidate)
		if err := ValidatePlan(candidate); err == nil {
			t.Fatalf("invalid plan admitted: %+v", candidate)
		}
	}
	for _, operation := range []Operation{{Kind: "other"}, {Kind: "type", From: stringValue("same"), To: stringValue("same")}, {Kind: "dependency", From: stringValue("a"), To: stringValue("b")}, {Kind: "priority", To: stringValue("O")}} {
		candidate := plan
		candidate.Operations = []Operation{operation}
		if err := ValidatePlan(candidate); err == nil {
			t.Fatalf("invalid operation admitted: %+v", operation)
		}
	}
	plan.TargetOrder = nil
	value := planJSON(plan)
	targets, _ := jsonProperty(value, "targets")
	if targets.object[0].key != "A" {
		t.Fatal("unordered new targets are not deterministic")
	}
	if err := ValidatePlan(plan); err != nil {
		t.Fatal(err)
	}
	plan.Operations = []Operation{}
	if err := ValidatePlan(plan); err != nil {
		t.Fatal(err)
	}
}

func TestNativePlanJSONSchema(t *testing.T) {
	_, _, file := planStoreGolden(t)
	document, err := parseDomainJSON(file)
	if err != nil {
		t.Fatal(err)
	}
	manifest, _ := jsonProperty(document, "manifest")
	valid := string(appendDomainJSON(manifest))
	for _, input := range []string{
		`{}`, strings.Replace(valid, `"version":1`, `"version":"1"`, 1),
		strings.Replace(valid, `"operations":[`, `"operations":null,"other":[`, 1),
		strings.Replace(valid, `"targets":{`, `"targets":null,"other":{`, 1),
		strings.Replace(valid, `"kind":"priority"`, `"kind":null`, 1),
		strings.Replace(valid, `"from":null,`, ``, 1),
		strings.Replace(valid, `"from":null`, `"from":[]`, 1),
		strings.Replace(valid, `"to":"O"`, `"to":false`, 1),
		strings.Replace(valid, `"field":"F"`, `"field":null`, 1),
		strings.Replace(valid, `"repository":"maddevsio/i247","number":2`, `"repository":null,"number":2`, 1),
		strings.Replace(valid, `"number":2`, `"number":null`, 1),
		strings.Replace(valid, `"number":2`, `"number":2.5`, 1),
		strings.Replace(valid, `"version":1`, `"version":2`, 1),
	} {
		value, err := parseDomainJSON([]byte(input))
		if err != nil {
			t.Fatal(err)
		}
		if _, err := decodePlan(value); err == nil {
			t.Fatalf("invalid plan JSON accepted: %s", input)
		}
	}
}
