package policy

import (
	"errors"
	"fmt"
	"strings"
	"testing"
	"time"
)

func fixture(kind Kind) Unit {
	return Unit{
		ID: "fixture", Owner: "test", Version: 1, Kind: kind,
		Params:    map[string]Param{"limit": {Type: "integer", FromConfig: "limit"}},
		Freshness: "at-delivery", Reason: "current facts", Deliver: []Delivery{{Point: Turn, Verbs: []string{"board"}}},
		RendererID: "fixture", RendererVersion: 1, MaxBytes: 100,
		Evaluate: func(_ map[string]any, facts map[string]any) (Evaluation, error) {
			state := "unknown"
			if facts != nil {
				state = "known"
			}
			return Evaluation{State: state, Facts: facts}, nil
		},
		Render: func(input RenderInput) (string, error) {
			if input.Format == "human" {
				return fmt.Sprintf("Fixture\nState: %s; limit: %v", input.Evaluation.State, input.Params["limit"]), nil
			}
			return fmt.Sprintf("fixture: %s limit=%v", input.Evaluation.State, input.Params["limit"]), nil
		},
	}
}

func inputFor(unit Unit) Input {
	return Input{Consumer: Consumer{Role: "coordinator", Stage: "implementation", Verb: "board", Point: Turn, Timezone: "UTC", BudgetBytes: 500}, Units: []Unit{unit}, Config: map[string]any{"limit": 10}}
}

func TestRuleAndSensorGoldens(t *testing.T) {
	for _, kind := range []Kind{Rule, Sensor} {
		t.Run(string(kind), func(t *testing.T) {
			input := inputFor(fixture(kind))
			input.Facts = map[string]map[string]any{"fixture": {"load": 15.1}}
			for _, format := range []string{"compact", "human"} {
				input.Consumer.Format = format
				result, err := Resolve(input)
				if err != nil {
					t.Fatal(err)
				}
				want := "fixture: known limit=10"
				if format == "human" {
					want = "Fixture\nState: known; limit: 10"
				}
				if result.Text != want || result.Selected[0].Evaluation.State != "known" {
					t.Fatalf("%+v", result)
				}
			}
		})
	}
}

func TestRoleStageVerbAndExpiry(t *testing.T) {
	unit := fixture(Rule)
	unit.Applies = Audience{Roles: []string{"coordinator"}, Stages: []string{"implementation"}, Verbs: []string{"board"}}
	issue := Issue{Repository: "example/repo", Number: 10}
	unit.Until = &Expiry{Issue: &issue}
	input := inputFor(unit)
	result, err := Resolve(input)
	if err != nil || !result.Selected[0].ExpiryUnknown || !strings.HasSuffix(result.Text, "(expiry unknown)") {
		t.Fatalf("%+v %v", result, err)
	}
	input.Issues = map[Issue]IssueObservation{issue: {Fresh: true, Closed: true}}
	result, err = Resolve(input)
	if err != nil || len(result.Selected) != 0 {
		t.Fatalf("%+v %v", result, err)
	}
	input.Issues[issue] = IssueObservation{Fresh: true}
	for _, field := range []string{"role", "stage", "verb", "point"} {
		changed := input
		switch field {
		case "role":
			changed.Consumer.Role = "reviewer"
		case "stage":
			changed.Consumer.Stage = ""
		case "verb":
			changed.Consumer.Verb = ""
		case "point":
			changed.Consumer.Point = Briefing
		}
		result, err = Resolve(changed)
		if err != nil || len(result.Selected) != 0 {
			t.Fatalf("%s: %+v %v", field, result, err)
		}
	}
	now := time.Date(2026, 11, 16, 0, 0, 0, 0, time.UTC)
	input.Units[0].Until = &Expiry{At: &now}
	input.Consumer.Now = now
	result, err = Resolve(input)
	if err != nil || len(result.Selected) != 0 {
		t.Fatalf("%+v %v", result, err)
	}
}

func TestBudgetOrderingAndOverrides(t *testing.T) {
	first, second := fixture(Rule), fixture(Sensor)
	first.ID, second.ID = "mandatory", "optional"
	first.Mandatory = true
	input := inputFor(second)
	input.Units = []Unit{second, first}
	result, err := Resolve(input)
	if err != nil || result.Selected[0].ID != "mandatory" {
		t.Fatalf("%+v %v", result, err)
	}
	input.Consumer.BudgetBytes = len(result.Text) - 1
	_, err = Resolve(input)
	var budgetError BudgetError
	if !errors.As(err, &budgetError) {
		t.Fatalf("expected budget error: %v", err)
	}
	input.Consumer.BudgetBytes = 500
	disabled := false
	input.Overrides = map[string]Override{"optional": {Version: 1, Enabled: &disabled}}
	result, err = Resolve(input)
	if err != nil || len(result.Selected) != 1 {
		t.Fatalf("%+v %v", result, err)
	}
	input.Overrides["mandatory"] = Override{Version: 1, Enabled: &disabled}
	if _, err = Resolve(input); err == nil {
		t.Fatal("disabled mandatory unit")
	}
	input.Overrides = map[string]Override{"optional": {Version: 2}}
	if _, err = Resolve(input); err == nil {
		t.Fatal("wrong contract version")
	}
	input.Overrides = nil
	input.Units[1] = second
	if _, err = Resolve(input); err == nil {
		t.Fatal("duplicate registry id")
	}
}

func TestStrictParams(t *testing.T) {
	minimum, maximum := 2.0, 5.0
	for _, test := range []struct {
		param     Param
		good, bad any
	}{
		{Param{Type: "integer", Min: &minimum, Max: &maximum}, 3, 1},
		{Param{Type: "number"}, 1.5, "1.5"},
		{Param{Type: "boolean"}, true, "true"},
		{Param{Type: "string"}, "value", false},
		{Param{Type: "duration"}, time.Second, -time.Second},
		{Param{Type: "enum", Enum: []string{"yes"}}, "yes", "no"},
		{Param{Type: "list", Items: &Param{Type: "string"}}, []string{"a"}, []int{1}},
	} {
		if err := validateValue(test.param, test.good); err != nil {
			t.Fatal(err)
		}
		if err := validateValue(test.param, test.bad); err == nil {
			t.Fatalf("accepted %v", test.bad)
		}
	}
	input := inputFor(fixture(Rule))
	input.Overrides = map[string]Override{"fixture": {Version: 1, Params: map[string]any{"limit": 20}}}
	if err := Validate(input); err == nil {
		t.Fatal("config binding overridden")
	}
	input.Overrides["fixture"] = Override{Version: 1, Params: map[string]any{"unknown": true}}
	if err := Validate(input); err == nil {
		t.Fatal("unknown param accepted")
	}
}

func TestDeliveryRefresh(t *testing.T) {
	input := inputFor(fixture(Sensor))
	input.Config["limit"] = 20
	input.Facts = nil
	input.Consumer.Format = "compact"
	result, err := Resolve(input)
	if err != nil || result.Text != "fixture: unknown limit=20" {
		t.Fatalf("%+v %v", result, err)
	}
}
