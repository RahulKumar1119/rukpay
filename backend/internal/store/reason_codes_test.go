package store

import (
	"context"
	"reflect"
	"testing"
)

// The codes of issue #12 are written and read back by both stores: the code on
// each line of the Explanation, and the code and the parts of the reason.
func TestReasonCodesRoundTripThroughBothStores(t *testing.T) {
	lines := []Contribution{
		{Signal: "amount", Points: 35, Reason: "This is a very large payment.", Code: "amount_top"},
		{Signal: "pattern_test_then_large", Points: 15, Reason: "Several small payments to this recipient were followed by a large one.", Code: "pattern_test_then_large"},
		// A line stored before codes existed has none, and keeps having none.
		{Signal: "late_night", Points: 10, Reason: "The payment is being made late at night."},
	}
	contractRun(t, func(t *testing.T, env *contractEnv) {
		ctx := context.Background()
		rec := explanationRecord("reason-codes-roundtrip", explanationCopy(lines))
		rec.ReasonCode = "locked"
		rec.ReasonParts = []string{"large_amount", "new_recipient"}
		if err := env.vs.Create(ctx, rec); err != nil {
			t.Fatalf("Create returned %v", err)
		}
		got, err := env.vs.Get(ctx, rec.ID)
		if err != nil {
			t.Fatalf("Get returned %v", err)
		}
		if !reflect.DeepEqual(got.Explanation, lines) {
			t.Errorf("Explanation = %#v, want %#v", got.Explanation, lines)
		}
		if got.ReasonCode != "locked" || !reflect.DeepEqual(got.ReasonParts, []string{"large_amount", "new_recipient"}) {
			t.Errorf("reason code %q parts %v, want locked and the two parts", got.ReasonCode, got.ReasonParts)
		}

		// A record without codes reads back without them.
		bare := explanationRecord("reason-codes-bare", nil)
		if err := env.vs.Create(ctx, bare); err != nil {
			t.Fatalf("Create returned %v", err)
		}
		back, err := env.vs.Get(ctx, bare.ID)
		if err != nil {
			t.Fatalf("Get returned %v", err)
		}
		if back.ReasonCode != "" || back.ReasonParts != nil {
			t.Errorf("a record without codes reads with code %q parts %v", back.ReasonCode, back.ReasonParts)
		}
	})
}

// The parts are copied by both stores, so no caller can change a stored reason
// through a slice it passed in or got back.
func TestReasonPartsAreCopiedByBothStores(t *testing.T) {
	contractRun(t, func(t *testing.T, env *contractEnv) {
		ctx := context.Background()
		passed := []string{"large_amount", "late_hour"}
		rec := explanationRecord("reason-parts-copy", nil)
		rec.ReasonCode = "locked"
		rec.ReasonParts = passed
		if err := env.vs.Create(ctx, rec); err != nil {
			t.Fatalf("Create returned %v", err)
		}
		passed[0] = "changed"
		got, err := env.vs.Get(ctx, rec.ID)
		if err != nil {
			t.Fatalf("Get returned %v", err)
		}
		if got.ReasonParts[0] != "large_amount" {
			t.Fatalf("a change to the slice given to Create reached the store: %v", got.ReasonParts)
		}
		got.ReasonParts[1] = "changed"
		again, err := env.vs.Get(ctx, rec.ID)
		if err != nil {
			t.Fatalf("second Get returned %v", err)
		}
		if again.ReasonParts[1] != "late_hour" {
			t.Fatalf("a change to a returned slice reached the store: %v", again.ReasonParts)
		}
	})
}
