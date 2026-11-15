package throttle

import (
	"testing"
	"time"
)

func TestHysteresisAndUnknownRetention(t *testing.T) {
	now := time.Date(2026, 11, 16, 0, 0, 0, 0, time.UTC)
	remaining, ceiling := 5.0, 2
	reset, later, older := now.Add(time.Hour), now.Add(2*time.Hour), now.Add(-time.Minute)
	complete := true
	bucket := Bucket{Key: "provider", Fresh: true, Remaining: &remaining, Reset: &reset, ObservedAt: &now, Complete: &complete, Levels: []Level{{ID: "low", BelowPercent: 10, RecoverPercent: 20, Strategy: "narrow", MaxImplementers: &ceiling}}}
	first := Evaluate([]Bucket{bucket}, nil, now)
	if first.Mode != "narrow" || *first.MaxImplementers != 2 {
		t.Fatal(first)
	}
	remaining = 15
	if *first.Reasons[0].Remaining != 5 {
		t.Fatal("prior observation aliases input")
	}
	bucket.Reset = &later
	retained := Evaluate([]Bucket{bucket}, first.Reasons, now)
	if retained.Mode != "narrow" || !retained.Reasons[0].Reset.Equal(later) {
		t.Fatal(retained)
	}
	remaining = 20
	if result := Evaluate([]Bucket{bucket}, retained.Reasons, now); result.Mode != "normal" {
		t.Fatal(result)
	}
	remaining = 100
	bucket.ObservedAt = &older
	if result := Evaluate([]Bucket{bucket}, first.Reasons, now); result.Mode != "narrow" || result.Reasons[0].Freshness != "last_known" {
		t.Fatal(result)
	}
	bucket.ObservedAt = &now
	complete = false
	if result := Evaluate([]Bucket{bucket}, first.Reasons, now); result.Mode != "narrow" || len(result.Unknown) != 1 {
		t.Fatal(result)
	}
	bucket.Remaining, bucket.Fresh = nil, false
	if result := Evaluate([]Bucket{bucket}, nil, now); result.Mode != "normal" || len(result.Unknown) != 1 {
		t.Fatal(result)
	}
	if result := Evaluate([]Bucket{bucket}, first.Reasons, now); result.Mode != "narrow" {
		t.Fatal(result)
	}
	if result := Evaluate([]Bucket{bucket}, first.Reasons, later); result.Mode != "normal" {
		t.Fatal(result)
	}
}

func TestBindingVisibilityAndCaps(t *testing.T) {
	now := time.Date(2026, 11, 16, 0, 0, 0, 0, time.UTC)
	remaining, ceiling, smaller := 0.0, 3, 1
	binding, other := "account-1", "account-2"
	bucket := Bucket{Key: "provider", Remaining: &remaining, Fresh: true, Levels: []Level{{ID: "low", BelowPercent: 10, RecoverPercent: 20, Strategy: "narrow", MaxImplementers: &ceiling}}, Binding: &binding}
	first := Evaluate([]Bucket{bucket}, nil, now)
	bucket.Binding, bucket.Fresh = &other, false
	if result := Evaluate([]Bucket{bucket}, first.Reasons, now); result.Mode != "normal" {
		t.Fatal(result)
	}
	bucket.Binding, bucket.Fresh = nil, true
	if result := Evaluate([]Bucket{bucket}, first.Reasons, now); result.Reasons[0].Binding == nil {
		t.Fatal(result)
	}
	bucket.VisibilityOnly = true
	if result := Evaluate([]Bucket{bucket}, nil, now); result.Mode != "normal" {
		t.Fatal(result)
	}
	bucket.VisibilityOnly, bucket.NarrowRoles = false, []string{}
	if result := Evaluate([]Bucket{bucket}, nil, now); result.Mode != "normal" {
		t.Fatal(result)
	}
	bucket.NarrowRoles = []string{"worker"}
	second := bucket
	second.Key, second.Levels = "second", []Level{{ID: "lower", BelowPercent: 10, Strategy: "narrow", MaxImplementers: &smaller}}
	if result := Evaluate([]Bucket{bucket, second}, nil, now); *result.MaxImplementers != 1 {
		t.Fatal(result)
	}
	second.Levels[0].Strategy = "stop"
	if result := Evaluate([]Bucket{bucket, second}, nil, now); result.Mode != "stop" {
		t.Fatal(result)
	}
	bucket.Remedy = &RemedyContext{Order: []string{"credits"}, Credits: true}
	if result := Evaluate([]Bucket{bucket}, nil, now); result.Mode != "normal" || !result.Reasons[0].Remedy.Credits {
		t.Fatal(result)
	}
}

func TestRemedyPlanning(t *testing.T) {
	resets := 2
	for _, test := range []struct {
		input    *RemedyContext
		selected string
		skipped  int
	}{
		{nil, "stop", 0},
		{&RemedyContext{Order: []string{"credits"}, Credits: true}, "credits", 0},
		{&RemedyContext{Order: []string{"credits", "reset"}, Resets: &resets, Keep: 1, Usable: true}, "reset", 1},
		{&RemedyContext{Order: []string{"reset", "notify"}}, "notify", 1},
		{&RemedyContext{Order: []string{"reset"}}, "stop", 1},
	} {
		result := PlanRemedy(test.input, "stop")
		if result.Selected != test.selected || len(result.Skipped) != test.skipped {
			t.Fatal(result)
		}
	}
}

func TestUnrelatedPriorAndRemedyNarrowFallback(t *testing.T) {
	now := time.Date(2026, 11, 16, 0, 0, 0, 0, time.UTC)
	remaining := 0.0
	bucket := Bucket{Key: "provider", Remaining: &remaining, Fresh: true, Levels: []Level{{ID: "low", BelowPercent: 10, Strategy: "stop"}}, Remedy: &RemedyContext{Order: []string{"narrow"}}}
	result := Evaluate([]Bucket{bucket}, []Reason{{Key: "unrelated"}}, now)
	if result.Mode != "narrow" || *result.MaxImplementers != 1 {
		t.Fatal(result)
	}
}
