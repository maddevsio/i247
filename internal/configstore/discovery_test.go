package configstore

import (
	"errors"
	"testing"
)

type filesystem struct {
	paths map[string]bool
	err   error
}

func (f filesystem) Stat(path string) (bool, error)  { return f.paths[path], f.err }
func (f filesystem) ReadFile(string) ([]byte, error) { return nil, f.err }

func TestDiscovery(t *testing.T) {
	fs := filesystem{paths: map[string]bool{"/repo/i247.yaml": true, "/repo/nested/i247.yaml": true, "/other/custom.yaml": true}}
	location, err := Discover(fs, "/repo/nested/child", "")
	if err != nil || location.Root != "/repo/nested" {
		t.Fatalf("%+v %v", location, err)
	}
	location, err = Discover(fs, "/repo", "../other/custom.yaml")
	if err != nil || location.Path != "/other/custom.yaml" {
		t.Fatalf("%+v %v", location, err)
	}
	if location.ResolvePath("docs/adr") != "/other/docs/adr" || location.ResolvePath("/absolute") != "/absolute" {
		t.Fatal(location)
	}
	for _, test := range []struct {
		cwd, override string
		fs            filesystem
	}{
		{"relative", "", fs},
		{"/missing", "", fs},
		{"/repo", "missing.yaml", fs},
		{"/repo", "", filesystem{err: errors.New("stat")}},
		{"/repo", "explicit", filesystem{err: errors.New("stat")}},
	} {
		if _, err := Discover(test.fs, test.cwd, test.override); err == nil {
			t.Fatalf("accepted %+v", test)
		}
	}
}
