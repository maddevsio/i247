package throttle

import (
	"slices"
	"time"
)

// Level contains schema-validated entry and recovery thresholds.
type Level struct {
	ID                           string
	BelowPercent, RecoverPercent float64
	Strategy                     string
	MaxImplementers              *int
}

// Bucket binds quota observations to their account/window identity.
// Nil Complete means no completeness restriction was supplied by the collector.
type Bucket struct {
	Key                        string
	Remaining                  *float64
	Reset, ObservedAt          *time.Time
	Fresh, VisibilityOnly      bool
	Complete                   *bool
	Levels                     []Level
	Binding                    *string
	AffectedRoles, NarrowRoles []string
	Remedy                     *RemedyContext
}

// Reason retains the observation that established a restriction across stale
// input. Unknown evidence never releases a previously established restriction.
type Reason struct {
	Key, Bucket, Rule, Strategy, Freshness string
	Cap                                    *int
	Remaining                              *float64
	Below                                  float64
	Reset, ObservedAt                      *time.Time
	VisibilityOnly                         bool
	Binding                                *string
	AffectedRoles                          []string
	Remedy                                 *Remedy
}

// Status is a pure admission projection, not permission to launch a worker.
type Status struct {
	Mode            string
	MaxImplementers *int
	Reasons         []Reason
	Unknown         []string
}

// Evaluate preserves hysteresis, chronology and conservative reset horizons.
// Callers persist the result before applying admission effects.
func Evaluate(buckets []Bucket, previous []Reason, now time.Time) Status {
	result := Status{Mode: "normal"}
	for _, bucket := range buckets {
		if !bucket.Fresh || bucket.Remaining == nil || bucket.Complete != nil && !*bucket.Complete {
			result.Unknown = append(result.Unknown, bucket.Key)
		}
		for _, level := range bucket.Levels {
			prior := findPrior(bucket, level, previous, now)
			reason := evaluateLevel(bucket, level, prior, now)
			if reason != nil {
				result.Reasons = append(result.Reasons, *reason)
			}
		}
	}
	applyReasons(&result)
	return result
}

func findPrior(bucket Bucket, level Level, previous []Reason, now time.Time) *Reason {
	for _, reason := range previous {
		if reason.Key != bucket.Key+"/"+level.ID {
			continue
		}
		if bucket.Binding != nil && (reason.Binding == nil || *reason.Binding != *bucket.Binding) {
			continue
		}
		if reason.Reset != nil && !reason.Reset.After(now) {
			continue
		}
		return &reason
	}
	return nil
}

func evaluateLevel(bucket Bucket, level Level, prior *Reason, now time.Time) *Reason {
	fresh := bucket.Fresh && bucket.Remaining != nil && (bucket.Reset == nil || bucket.Reset.After(now))
	if prior != nil && prior.ObservedAt != nil && bucket.ObservedAt != nil && bucket.ObservedAt.Before(*prior.ObservedAt) {
		fresh = false
	}
	if !fresh || prior != nil && bucket.Complete != nil && !*bucket.Complete {
		return retain(bucket, prior, fresh)
	}
	threshold := level.BelowPercent
	if prior != nil {
		threshold = level.RecoverPercent
	}
	if *bucket.Remaining >= threshold {
		return nil
	}
	return buildReason(bucket, level, prior)
}

func buildReason(bucket Bucket, level Level, prior *Reason) *Reason {
	remedy := PlanRemedy(bucket.Remedy, level.Strategy)
	reason := Reason{Key: bucket.Key + "/" + level.ID, Bucket: bucket.Key, Rule: level.ID, Strategy: remedy.Strategy, Remaining: detached(bucket.Remaining), Below: level.BelowPercent, Reset: detached(bucket.Reset), ObservedAt: detached(bucket.ObservedAt), Freshness: "fresh", VisibilityOnly: bucket.VisibilityOnly || remedy.Credits, Binding: detached(bucket.Binding)}
	reason.AffectedRoles = slices.Clone(bucket.AffectedRoles)
	if remedy.Strategy == "narrow" {
		reason.AffectedRoles = slices.Clone(bucket.NarrowRoles)
		if bucket.NarrowRoles == nil || len(bucket.NarrowRoles) > 0 {
			ceiling := 1
			if level.MaxImplementers != nil {
				ceiling = *level.MaxImplementers
			}
			reason.Cap = &ceiling
		}
	}
	if prior != nil {
		reason.Reset = ResetHorizon(prior.Reset, bucket.Reset)
		if reason.Binding == nil {
			reason.Binding = detached(prior.Binding)
		}
	}
	if bucket.Remedy != nil {
		reason.Remedy = &remedy
	}
	return &reason
}

func retain(bucket Bucket, prior *Reason, fresh bool) *Reason {
	if prior == nil {
		return nil
	}
	reason := *prior
	reason.AffectedRoles = slices.Clone(prior.AffectedRoles)
	reason.Freshness, reason.VisibilityOnly = "last_known", bucket.VisibilityOnly
	if fresh {
		reason.Reset = ResetHorizon(prior.Reset, bucket.Reset)
	}
	return &reason
}

func detached[T any](value *T) *T {
	if value == nil {
		return nil
	}
	cloned := *value
	return &cloned
}

func applyReasons(result *Status) {
	for _, reason := range result.Reasons {
		if reason.VisibilityOnly {
			continue
		}
		if reason.Strategy == "stop" {
			result.Mode = "stop"
		}
		if reason.Cap != nil && (result.MaxImplementers == nil || *reason.Cap < *result.MaxImplementers) {
			ceiling := *reason.Cap
			result.MaxImplementers = &ceiling
		}
	}
	if result.Mode != "stop" && result.MaxImplementers != nil {
		result.Mode = "narrow"
	}
}
