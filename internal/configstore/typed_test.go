package configstore

import "testing"

func TestTypedReadUsesDiscoveryAndExplicitConfig(t *testing.T) {
	files := configFiles{data: map[string][]byte{"/repo/i247.yaml": []byte(minimalConfig), "/other/custom.yaml": []byte(minimalConfig)}}
	for _, override := range []string{"", "../other/custom.yaml"} {
		config, err := Read(files, "/repo", override)
		if err != nil {
			t.Fatal(err)
		}
		root := "/repo"
		if override != "" {
			root = "/other"
		}
		if config.Projects["example"].Root != root || config.Projects["example"].CI.Runners != 1 || config.Profiles["default"].Provider != "claude" {
			t.Fatalf("%+v", config)
		}
	}
	if _, err := Read(files, "/missing", ""); err == nil {
		t.Fatal("missing config accepted")
	}
}

func TestTypedProjectionIsDetached(t *testing.T) {
	document, err := Parse([]byte(minimalConfig), Location{Root: "/repo"})
	if err != nil {
		t.Fatal(err)
	}
	typed, err := document.Typed()
	if err != nil {
		t.Fatal(err)
	}
	typed.Roles["steward"].Permissions[0] = "changed"
	if array(dictionary(dictionary(document.Data["roles"])["steward"])["permissions"])[0] != "github.update" {
		t.Fatal("typed role aliases document")
	}
	for _, data := range []map[string]any{{"invalid": make(chan int)}, {"version": "wrong"}} {
		if _, err := (Document{Data: data}).Typed(); err == nil {
			t.Fatal("invalid typed document accepted")
		}
	}
}
