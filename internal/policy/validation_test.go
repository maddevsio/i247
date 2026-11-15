package policy

import (
	"errors"
	"testing"
	"time"
)

func TestInvalidDefinitions(t *testing.T) {
	for name, mutate := range map[string]func(*Unit){
		"id":           func(u *Unit) { u.ID = "INVALID" },
		"version":      func(u *Unit) { u.Version = 0 },
		"kind":         func(u *Unit) { u.Kind = "invalid" },
		"renderer":     func(u *Unit) { u.Render = nil },
		"audience":     func(u *Unit) { u.Applies.Roles = []string{} },
		"expiry-empty": func(u *Unit) { u.Until = &Expiry{} },
		"expiry-issue": func(u *Unit) { u.Until = &Expiry{Issue: &Issue{}} },
		"point":        func(u *Unit) { u.Deliver = []Delivery{{Point: "invalid"}} },
		"turn":         func(u *Unit) { u.Deliver = []Delivery{{Point: Turn}} },
		"stage":        func(u *Unit) { u.Deliver = []Delivery{{Point: StageEntry}} },
		"schedule":     func(u *Unit) { u.Deliver = []Delivery{{Point: Schedule}} },
		"event":        func(u *Unit) { u.Deliver = []Delivery{{Point: Event}} },
		"freshness":    func(u *Unit) { u.Freshness = "invalid" },
	} {
		t.Run(name, func(t *testing.T) {
			unit := fixture(Rule)
			mutate(&unit)
			if _, err := Resolve(inputFor(unit)); err == nil {
				t.Fatal("invalid definition accepted")
			}
		})
	}
	for _, test := range []struct {
		freshness  string
		deliveries []Delivery
	}{
		{"start", []Delivery{{Point: Briefing}}},
		{"at-delivery", []Delivery{{Point: StageEntry, Stages: []string{"implementation"}}}},
		{"periodic", []Delivery{{Point: Schedule, Schedules: []string{"quotas"}}}},
		{"both", []Delivery{{Point: Event, Events: []string{"delivered"}}, {Point: Schedule, Schedules: []string{"quotas"}}}},
	} {
		unit := fixture(Rule)
		unit.Freshness, unit.Deliver = test.freshness, test.deliveries
		if err := Validate(inputFor(unit)); err != nil {
			t.Fatal(err)
		}
	}
}

func TestInvalidConsumerAndOverrides(t *testing.T) {
	for _, mutate := range []func(*Input){
		func(i *Input) { i.Consumer.BudgetBytes = -1 },
		func(i *Input) { i.Consumer.Timezone = "not/a/zone" },
		func(i *Input) { i.Overrides = map[string]Override{"unknown": {Version: 1}} },
		func(i *Input) { i.Overrides = map[string]Override{"fixture": {Version: 1, Deliver: []Delivery{}}} },
	} {
		input := inputFor(fixture(Rule))
		mutate(&input)
		if err := Validate(input); err == nil {
			t.Fatal("invalid input accepted")
		}
	}
	input := inputFor(fixture(Rule))
	input.Overrides = map[string]Override{"fixture": {Version: 1, Deliver: []Delivery{{Point: Turn, Verbs: []string{"other"}}}}}
	result, err := Resolve(input)
	if err != nil || len(result.Selected) != 0 {
		t.Fatalf("%+v %v", result, err)
	}
}

func TestParamDefaultsAndRequirements(t *testing.T) {
	unit := fixture(Rule)
	unit.Params = map[string]Param{"limit": {Type: "integer", Default: int64(3)}}
	input := inputFor(unit)
	if _, err := Resolve(input); err != nil {
		t.Fatal(err)
	}
	for _, definition := range []Param{{Type: "integer"}, {Type: "integer", Required: true}, {Type: "unknown", Default: 1}} {
		input.Units[0].Params["limit"] = definition
		if _, err := Resolve(input); err == nil {
			t.Fatal("invalid parameter accepted")
		}
	}
	input.Units[0].Params["limit"] = Param{Type: "integer", Default: 3}
	input.Overrides = map[string]Override{"fixture": {Version: 1, Params: map[string]any{"limit": 4}}}
	if _, err := Resolve(input); err != nil {
		t.Fatal(err)
	}
	maximum := 5.0
	for _, value := range []any{6, 2.5} {
		if err := validateValue(Param{Type: "integer", Max: &maximum}, value); err == nil {
			t.Fatal("invalid numeric value accepted")
		}
	}
	if _, ok := numeric("1"); ok {
		t.Fatal("coerced string")
	}
	if err := validateValue(Param{Type: "list"}, []string{}); err == nil {
		t.Fatal("untyped list accepted")
	}
}

func TestEvaluationAndRenderingFailures(t *testing.T) {
	input := inputFor(fixture(Rule))
	sentinel := errors.New("evaluation failure")
	input.Units[0].Evaluate = func(map[string]any, map[string]any) (Evaluation, error) { return Evaluation{}, sentinel }
	if _, err := Resolve(input); !errors.Is(err, sentinel) {
		t.Fatal(err)
	}
	input.Units[0].Evaluate = func(map[string]any, map[string]any) (Evaluation, error) {
		return Evaluation{State: "not-applicable"}, nil
	}
	if result, err := Resolve(input); err != nil || len(result.Selected) != 0 {
		t.Fatalf("%+v %v", result, err)
	}
	input = inputFor(fixture(Rule))
	input.Units[0].Render = func(RenderInput) (string, error) { return "", sentinel }
	if _, err := Resolve(input); !errors.Is(err, sentinel) {
		t.Fatal(err)
	}
	input.Units[0].Render = func(RenderInput) (string, error) { return "oversized", nil }
	input.Units[0].MaxBytes = 1
	if _, err := Resolve(input); err == nil {
		t.Fatal("oversized line accepted")
	}
}

func TestBudgetOmissionAndOrder(t *testing.T) {
	first, last := fixture(Rule), fixture(Sensor)
	first.ID, last.ID = "first", "last"
	first.Order, last.Order = 1, 2
	first.Render = func(RenderInput) (string, error) { return "first", nil }
	last.Render = func(RenderInput) (string, error) {
		return "a long optional policy that cannot fit in the available context budget", nil
	}
	input := inputFor(first)
	input.Units = []Unit{last, first}
	input.Consumer.BudgetBytes = 45
	result, err := Resolve(input)
	if err != nil || len(result.Omitted) != 1 || result.Omitted[0] != "last" {
		t.Fatalf("%+v %v", result, err)
	}
	input.Units[1].Mandatory = true
	if _, err := Resolve(input); err != nil {
		t.Fatal(err)
	}
	input.Consumer.BudgetBytes = 0
	if _, err := Resolve(input); err == nil {
		t.Fatal("mandatory output silently omitted")
	}
	input.Consumer.BudgetBytes = 500
	input.Units[0].Order = 1
	if result, err := Resolve(input); err != nil || result.Selected[0].ID != "first" {
		t.Fatalf("%+v %v", result, err)
	}
}

func TestExpiryObservationAndDeliveryDedup(t *testing.T) {
	input := inputFor(fixture(Sensor))
	issue := Issue{Repository: "example/repo", Number: 1}
	input.Units[0].Until = &Expiry{Issue: &issue}
	input.Issues = map[Issue]IssueObservation{issue: {Closed: true}}
	input.Units[0].Deliver = append(input.Units[0].Deliver, input.Units[0].Deliver[0])
	result, err := Resolve(input)
	if err != nil || len(result.Selected[0].Points) != 1 {
		t.Fatalf("%+v %v", result, err)
	}
	future := time.Date(2030, 1, 1, 0, 0, 0, 0, time.UTC)
	input.Units[0].Until = &Expiry{At: &future}
	if _, err := Resolve(input); err != nil {
		t.Fatal(err)
	}
}

func TestLexicalPolicyOrdering(t *testing.T) {
	a, b := fixture(Rule), fixture(Rule)
	a.ID, b.ID = "a", "b"
	input := inputFor(a)
	input.Units = []Unit{b, a}
	_ = requireFirst(t, input, "a")
	input.Units[0].Order = -1
	_ = requireFirst(t, input, "b")
}

func TestBudgetErrorMessage(t *testing.T) {
	if (BudgetError{Required: 100}).Error() != "budget-too-small" {
		t.Fatal("unstable budget diagnostic")
	}
}

func TestMandatoryPrecedesOptional(t *testing.T) {
	mandatory, optional := fixture(Check), fixture(Context)
	mandatory.ID, mandatory.Mandatory, optional.ID = "mandatory", true, "optional"
	input := inputFor(mandatory)
	input.Units = []Unit{mandatory, optional}
	_ = requireFirst(t, input, "mandatory")
}

func requireFirst(t *testing.T, input Input, id string) Result {
	t.Helper()
	result, err := Resolve(input)
	if err != nil {
		t.Fatal(err)
	}
	if len(result.Selected) == 0 || result.Selected[0].ID != id {
		t.Fatalf("expected %s first: %+v", id, result)
	}
	return result
}
