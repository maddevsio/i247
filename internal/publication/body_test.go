package publication

import (
	"strings"
	"testing"
)

func TestBodyRoundTrip(t *testing.T) {
	state := fixture()
	state["future"] = Record{"nested": "Привет <body> &"}
	prose := "Human text\n```markdown\n" + MetadataStart + "\n" + MetadataEnd + "\n```\n"
	body, err := ReplaceBodyState(prose, state, DefaultMetadataBudget, nil)
	if err != nil {
		t.Fatal(err)
	}
	read, err := ReadBodyState(body, text(state["issue"]))
	if err != nil || object(read["future"])["nested"] != "Привет <body> &" {
		t.Fatal(read, err)
	}
	body2, err := ReplaceBodyState(body, read, DefaultMetadataBudget, nil)
	if err != nil || body != body2 || !strings.HasSuffix(body, prose) {
		t.Fatal(err, body2)
	}
	noMetadata, err := ReadBodyState(prose, "any")
	if err != nil || len(noMetadata) != 0 {
		t.Fatal(noMetadata, err)
	}
	_, err = ReadBodyState(body, "different")
	requireError(t, err, "different issue")
	newer := clone(state)
	newer["schemaVersion"] = float64(2)
	_, err = ReplaceBodyState(body, newer, DefaultMetadataBudget, nil)
	requireError(t, err, "newer factory")
	newerBody, _ := renderBody("", newer, section{})
	_, err = ReplaceBodyState(newerBody, state, DefaultMetadataBudget, nil)
	requireError(t, err, "newer factory")
	state["issue"] = "https://github.com/o/r/issues/0"
	object(mustReceipt(t, state)["command"])["verb"] = "task-new"
	object(mustReceipt(t, state)["command"])["issue"] = float64(0)
	creating, _ := renderBody("", state, section{})
	if _, err := ReadBodyState(creating, "https://github.com/o/r/issues/8"); err != nil {
		t.Fatal(err)
	}
	object(mustReceipt(t, state)["command"])["finishedAt"] = "done"
	creating, _ = renderBody("", state, section{})
	_, err = ReadBodyState(creating, "https://github.com/o/r/issues/8")
	requireError(t, err, "different issue")
	_, err = ReadBodyState(creating, "no-slash")
	requireError(t, err, "different issue")
}

func TestMalformedBodies(t *testing.T) {
	for _, body := range []string{MetadataStart, MetadataEnd + "\n" + MetadataStart, MetadataStart + "\n" + MetadataEnd + "\n" + MetadataStart} {
		_, err := ReadBodyState(body, "any")
		requireError(t, err, "Malformed")
		_, err = ReplaceBodyState(body, fixture(), 100, nil)
		requireError(t, err, "Malformed")
	}
	for _, sample := range []struct{ content, want string }{{"none", "Missing production"}, {"```json\n{\n```", "unexpected"}, {strings.Repeat("x", 65537), "exceeds"}} {
		_, err := ReadBodyState(MetadataStart+"\n"+sample.content+"\n"+MetadataEnd, "any")
		requireError(t, err, sample.want)
	}
	for _, fence := range []string{"~~~", "````"} {
		body := fence + "\n" + MetadataStart + "\n" + fence + "suffix\n" + MetadataEnd + "\n" + fence + "\n"
		state, err := ReadBodyState(body, "any")
		if len(state) != 0 || err != nil {
			t.Fatal(state, err)
		}
	}
}

func TestBodyBudgets(t *testing.T) {
	if err := AssertBodyBudget(strings.Repeat("a", BodyByteLimit)); err != nil {
		t.Fatal(err)
	}
	requireError(t, AssertBodyBudget(strings.Repeat("я", BodyByteLimit/2+1)), "65536-byte")
	state := fixture()
	state["unreferenced"] = strings.Repeat("x", 10000)
	calls := 0
	body, err := ReplaceBodyState("prose", state, 2000, func(value Record) (bool, error) { calls++; delete(value, "unreferenced"); return true, nil })
	if err != nil || calls != 1 || len(body) > 2000 {
		t.Fatal(calls, err, len(body))
	}
	body, err = ReplaceBodyState("prose", state, 1, func(Record) (bool, error) { return false, nil })
	if err != nil || body == "" {
		t.Fatal(err)
	}
	_, err = ReplaceBodyState("prose", state, 1, func(Record) (bool, error) { return false, errTest })
	requireError(t, err, "test failure")
	_, err = ReplaceBodyState(strings.Repeat("p", BodyByteLimit), state, DefaultMetadataBudget, nil)
	requireError(t, err, "65536-byte")
	state["invalid"] = make(chan int)
	_, err = ReplaceBodyState("", state, DefaultMetadataBudget, nil)
	requireError(t, err, "unsupported type")
	_, err = EncodeJSON(state)
	requireError(t, err, "unsupported type")
}
