package throttle

// RemedyContext is fresh reset/credit availability supplied by its owning
// collector. Planning never spends credits, resets a pool or sends a notice.
type RemedyContext struct {
	Order           []string
	Resets          *int
	Keep            int
	Usable, Credits bool
}

// Remedy preserves the selected strategy and the reasons alternatives failed.
type Remedy struct {
	Strategy, Selected string
	Credits            bool
	Skipped            []string
}

// PlanRemedy chooses the first currently available explicit remedy, otherwise
// the threshold fallback. A planned reset itself imposes no admission cap.
func PlanRemedy(input *RemedyContext, fallback string) Remedy {
	result := Remedy{Strategy: fallback, Selected: fallback}
	if input == nil {
		return result
	}
	for _, entry := range input.Order {
		switch {
		case entry == "credits" && input.Credits:
			result.Credits, result.Selected = true, entry
			return result
		case entry == "reset" && input.Usable && input.Resets != nil && *input.Resets > input.Keep:
			result.Strategy, result.Selected = entry, entry
			return result
		case entry == "notify" || entry == "narrow" || entry == "stop":
			result.Strategy, result.Selected = entry, entry
			return result
		case entry == "credits":
			result.Skipped = append(result.Skipped, "credits: no fresh available credits")
		default:
			result.Skipped = append(result.Skipped, "reset: unavailable, reserved or window budget exhausted")
		}
	}
	return result
}
