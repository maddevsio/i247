package policy

import "slices"

func matches(list []string, value string) bool { return list == nil || slices.Contains(list, value) }

func applicable(audience Audience, consumer Consumer) bool {
	return matches(audience.Roles, consumer.Role) && matches(audience.Stages, consumer.Stage) && matches(audience.Verbs, consumer.Verb) && matches(audience.Events, consumer.Event)
}

func matchedPoints(deliveries []Delivery, consumer Consumer) []Point {
	var points []Point
	for _, delivery := range deliveries {
		if delivery.Point != consumer.Point {
			continue
		}
		if !matches(delivery.Verbs, consumer.Verb) || !matches(delivery.Stages, consumer.Stage) || !matches(delivery.Schedules, consumer.Schedule) || !matches(delivery.Events, consumer.Event) {
			continue
		}
		if !slices.Contains(points, delivery.Point) {
			points = append(points, delivery.Point)
		}
	}
	return points
}

func expired(expiry *Expiry, input Input) (bool, bool) {
	if expiry == nil {
		return false, false
	}
	if expiry.At != nil {
		return !input.Consumer.Now.Before(*expiry.At), false
	}
	observation, ok := input.Issues[*expiry.Issue]
	if !ok || !observation.Fresh {
		return false, true
	}
	return observation.Closed, false
}
