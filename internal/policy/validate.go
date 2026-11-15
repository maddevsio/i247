package policy

import (
	"fmt"
	"regexp"
	"slices"
	"time"
)

var slug = regexp.MustCompile(`^[a-z][a-z0-9]*(-[a-z0-9]+)*$`)

// Validate checks the assembled registry before any evaluation or external action.
// Domain owners validate references against their registered role/verb catalogs.
func Validate(input Input) error {
	ids := make(map[string]bool)
	for _, unit := range input.Units {
		if ids[unit.ID] {
			return fmt.Errorf("duplicate policy: %s", unit.ID)
		}
		ids[unit.ID] = true
		if err := validateUnit(unit); err != nil {
			return fmt.Errorf("policies.%s: %w", unit.ID, err)
		}
		override, ok := input.Overrides[unit.ID]
		if ok && override.Version != unit.Version {
			return fmt.Errorf("policies.%s: version mismatch", unit.ID)
		}
		if unit.Mandatory && override.Enabled != nil && !*override.Enabled {
			return fmt.Errorf("policies.%s: mandatory unit cannot be disabled", unit.ID)
		}
		if _, err := resolveParams(unit, override, input.Config); err != nil {
			return err
		}
		if override.Deliver != nil {
			changed := unit
			changed.Deliver = override.Deliver
			if err := validateUnit(changed); err != nil {
				return err
			}
		}
	}
	for id := range input.Overrides {
		if !ids[id] {
			return fmt.Errorf("policies.%s: unknown override", id)
		}
	}
	if input.Consumer.BudgetBytes < 0 {
		return fmt.Errorf("budget must be nonnegative")
	}
	if _, err := time.LoadLocation(input.Consumer.Timezone); err != nil {
		return fmt.Errorf("invalid policy timezone")
	}
	return nil
}

func validateUnit(unit Unit) error {
	if !slug.MatchString(unit.ID) || unit.Version < 1 {
		return fmt.Errorf("expected slug and positive version")
	}
	if !slices.Contains([]Kind{Rule, Sensor, Check, Context}, unit.Kind) {
		return fmt.Errorf("invalid kind")
	}
	if unit.Render == nil || unit.Evaluate == nil || unit.RendererID == "" || unit.RendererVersion < 1 || unit.MaxBytes < 1 {
		return fmt.Errorf("renderer/evaluator contract missing")
	}
	for _, list := range [][]string{unit.Applies.Roles, unit.Applies.Stages, unit.Applies.Verbs, unit.Applies.Events} {
		if list != nil && len(list) == 0 {
			return fmt.Errorf("empty applicability list")
		}
	}
	if unit.Until != nil {
		if (unit.Until.At == nil) == (unit.Until.Issue == nil) {
			return fmt.Errorf("until requires exactly one expiry")
		}
		if unit.Until.Issue != nil && (unit.Until.Issue.Repository == "" || unit.Until.Issue.Number < 1) {
			return fmt.Errorf("invalid expiry issue")
		}
	}
	return validateDelivery(unit)
}

func validateDelivery(unit Unit) error {
	points := make(map[Point]bool)
	for _, delivery := range unit.Deliver {
		points[delivery.Point] = true
		switch delivery.Point {
		case Briefing:
		case Turn:
			if len(delivery.Verbs) == 0 {
				return fmt.Errorf("turn requires verbs")
			}
		case StageEntry:
			if len(delivery.Stages) == 0 {
				return fmt.Errorf("stage-entry requires stages")
			}
		case Schedule:
			if len(delivery.Schedules) == 0 {
				return fmt.Errorf("schedule requires schedules")
			}
		case Event:
			if len(delivery.Events) == 0 {
				return fmt.Errorf("event requires events")
			}
		default:
			return fmt.Errorf("unknown delivery point")
		}
	}
	action := points[Turn] || points[StageEntry] || points[Event]
	valid := false
	switch unit.Freshness {
	case "start":
		valid = points[Briefing]
	case "at-delivery":
		valid = action
	case "periodic":
		valid = points[Schedule]
	case "both":
		valid = action && points[Schedule]
	}
	if !valid || unit.Reason == "" {
		return fmt.Errorf("freshness requires delivery points and reason")
	}
	return nil
}
