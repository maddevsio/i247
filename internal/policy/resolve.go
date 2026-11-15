package policy

import (
	"fmt"
	"slices"
	"strings"
	"unicode/utf8"
)

// Resolve evaluates each selected unit once using the delivery's shared snapshot.
// Callers collect sensor observations before this pure operation.
func Resolve(input Input) (Result, error) {
	params, err := prepare(input)
	if err != nil {
		return Result{}, err
	}
	units := slices.Clone(input.Units)
	slices.SortFunc(units, func(a, b Unit) int {
		if a.Mandatory != b.Mandatory {
			if a.Mandatory {
				return -1
			}
			return 1
		}
		if a.Order != b.Order {
			if a.Order < b.Order {
				return -1
			}
			return 1
		}
		return strings.Compare(a.ID, b.ID)
	})
	candidates := make([]Selected, 0, len(units))
	mandatory := 0
	for _, unit := range units {
		selected, err := selectUnit(unit, input, params[unit.ID])
		if err != nil {
			return Result{}, err
		}
		if selected.ID == "" {
			continue
		}
		candidates = append(candidates, selected)
		if unit.Mandatory {
			mandatory++
		}
	}
	return fit(candidates, mandatory, input.Consumer.BudgetBytes)
}

func selectUnit(unit Unit, input Input, params map[string]any) (Selected, error) {
	override := input.Overrides[unit.ID]
	disabled := unit.Disabled
	if override.Enabled != nil {
		disabled = !*override.Enabled
	}
	if disabled || !applicable(unit.Applies, input.Consumer) {
		return Selected{}, nil
	}
	deliveries := unit.Deliver
	if override.Deliver != nil {
		deliveries = override.Deliver
	}
	points := matchedPoints(deliveries, input.Consumer)
	ended, unknown := expired(unit.Until, input)
	if len(points) == 0 || ended {
		return Selected{}, nil
	}
	evaluation, err := unit.Evaluate(params, input.Facts[unit.ID])
	if err != nil {
		return Selected{}, err
	}
	evaluation.ID, evaluation.Version = unit.ID, unit.Version
	if evaluation.State == "not-applicable" {
		return Selected{}, nil
	}
	text, err := unit.Render(RenderInput{Evaluation: evaluation, Params: params, Channel: input.Consumer.Channel, Format: input.Consumer.Format, Locale: input.Consumer.Locale, Timezone: input.Consumer.Timezone})
	if err != nil {
		return Selected{}, err
	}
	if unknown {
		text += " (expiry unknown)"
	}
	if !utf8.ValidString(text) || len(text) > unit.MaxBytes {
		return Selected{}, fmt.Errorf("policies.%s: rendered unit exceeds byte cap or invalid UTF-8", unit.ID)
	}
	return Selected{ID: unit.ID, Version: unit.Version, Points: points, ExpiryUnknown: unknown, Evaluation: evaluation, Text: text}, nil
}

func omission(count int) string { return fmt.Sprintf("policies: %d omitted; see briefing", count) }

func fit(candidates []Selected, mandatory, budget int) (Result, error) {
	texts := make([]string, len(candidates))
	for index, candidate := range candidates {
		texts[index] = candidate.Text
	}
	if text := strings.Join(texts, "\n"); len(text) <= budget {
		return Result{Selected: candidates, Text: text}, nil
	}
	required := len(strings.Join(texts[:mandatory], "\n"))
	if mandatory < len(candidates) {
		if mandatory > 0 {
			required++
		}
		required += len(omission(len(candidates) - mandatory))
	}
	if required > budget {
		return Result{}, BudgetError{Required: required}
	}
	admitted := mandatory
	for count := mandatory + 1; count <= len(candidates); count++ {
		lines := slices.Clone(texts[:count])
		if count < len(candidates) {
			lines = append(lines, omission(len(candidates)-count))
		}
		if len(strings.Join(lines, "\n")) <= budget {
			admitted = count
		}
	}
	result := Result{Selected: candidates[:admitted]}
	lines := slices.Clone(texts[:admitted])
	for _, candidate := range candidates[admitted:] {
		result.Omitted = append(result.Omitted, candidate.ID)
	}
	if len(result.Omitted) > 0 {
		lines = append(lines, omission(len(result.Omitted)))
	}
	result.Text = strings.Join(lines, "\n")
	return result, nil
}
