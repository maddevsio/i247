package output

import "testing"

func TestRender(t *testing.T) {
	document := Document{ID: "fixture", Title: "Host <load>", Compact: "load unknown", Lines: []string{"A&B"}}
	for _, test := range []struct {
		format Format
		want   string
	}{
		{Compact, "load unknown"},
		{Human, "Host <load>\nA&B"},
		{Text, "Host <load>\nA&B"},
		{TelegramHTML, "<b>Host &lt;load&gt;</b>\nA&amp;B"},
		{JSON, `{"id":"fixture","title":"Host \u003cload\u003e","compact":"load unknown","lines":["A\u0026B"]}`},
	} {
		got, err := Render(document, test.format)
		if err != nil || got != test.want {
			t.Fatalf("%s: %q %v", test.format, got, err)
		}
	}
	if _, err := Render(document, "invalid"); err == nil {
		t.Fatal("unsupported format")
	}
}
