package beneficiary

import (
	"encoding/json"
	"math"
	"math/big"
	"reflect"
	"strings"
	"testing"

	"pgregory.net/rapid"

	"github.com/RahulKumar1119/rukpay/backend/internal/store"
)

// bigAge is the whole hours from added to now, with no overflow, never below 0.
func bigAge(added, now int64) int64 {
	d := new(big.Int).Sub(big.NewInt(now), big.NewInt(added))
	if d.Sign() <= 0 {
		return 0
	}
	return d.Div(d, big.NewInt(3600)).Int64()
}

// bigEligible is added plus the waiting period, stopping at the largest int64.
func bigEligible(added int64, pressure bool) int64 {
	wait := int64(259_200)
	if pressure {
		wait = 604_800
	}
	sum := new(big.Int).Add(big.NewInt(added), big.NewInt(wait))
	if sum.Cmp(big.NewInt(math.MaxInt64)) > 0 {
		return math.MaxInt64
	}
	return sum.Int64()
}

// wantIndicators is Requirement 19.5 written out again, in its fixed order.
func wantIndicators(rec store.BeneficiaryRecord, now int64) []string {
	list := []string{}
	if bigAge(rec.AddedAt, now) < 24 {
		list = append(list, "ADDED_RECENTLY")
	}
	if rec.PressureFlag {
		list = append(list, "ADDED_UNDER_PRESSURE")
	}
	if rec.VerifiedAt == nil {
		list = append(list, "NOT_VERIFIED")
	}
	if now < bigEligible(rec.AddedAt, rec.PressureFlag) {
		list = append(list, "WAITING_PERIOD")
	}
	if rec.FirstPaymentINR != nil && *rec.FirstPaymentINR >= 10_000 {
		list = append(list, "FIRST_PAYMENT_LARGE")
	}
	if rec.Protection == store.ProtectionExtraCare {
		list = append(list, "EXTRA_CARE_ON")
	}
	return list
}

// Feature: risk-intelligence, Property 24: Derived view fields depend only on the record and the time
//
// age_hours, trust_eligible_at and indicators follow the stored fields and the
// clock, exactly, for any int64 times. A longer history, or a different payment
// count, changes none of them. The indicators are never null, and the view never
// carries the payment count or the first payment amount.
//
// **Validates: Requirements 19.3, 19.4, 19.5, 19.6**
func TestViewFieldsDependOnlyOnRecordAndTime(t *testing.T) {
	rapid.Check(t, func(rt *rapid.T) {
		rec := recordGen().Draw(rt, "record")
		if rapid.Bool().Draw(rt, "extreme") {
			rec.AddedAt = rapid.OneOf(rapid.Int64(), rapid.SampledFrom([]int64{math.MinInt64, math.MaxInt64, -1, 0})).Draw(rt, "added")
		}
		normal, pressure := bigEligible(rec.AddedAt, false), bigEligible(rec.AddedAt, true)
		now := rapid.OneOf(
			rapid.Int64(),
			rapid.SampledFrom([]int64{
				math.MinInt64, math.MaxInt64, rec.AddedAt, normal - 1, normal, pressure - 1, pressure,
			}),
		).Draw(rt, "now")

		view := NewView(rec, now, false)
		if again := NewView(rec, now, false); !reflect.DeepEqual(view, again) {
			rt.Fatalf("two views of one record at one time differ")
		}
		if view.AgeHours != bigAge(rec.AddedAt, now) || view.AgeHours < 0 {
			rt.Fatalf("age_hours = %d, want %d", view.AgeHours, bigAge(rec.AddedAt, now))
		}
		if view.EligibleAt != bigEligible(rec.AddedAt, rec.PressureFlag) {
			rt.Fatalf("trust_eligible_at = %d, want %d", view.EligibleAt, bigEligible(rec.AddedAt, rec.PressureFlag))
		}
		if view.Indicators == nil {
			rt.Fatalf("indicators is nil")
		}
		if want := wantIndicators(rec, now); !reflect.DeepEqual(view.Indicators, want) {
			rt.Fatalf("indicators = %v, want %v", view.Indicators, want)
		}
		if (view.VerifiedAt == nil) != (rec.VerifiedAt == nil) {
			rt.Fatalf("verified_at presence differs from the record")
		}

		// More history, or other payments, move none of the derived fields.
		other := snapshot(rec)
		for i := 0; i < rapid.IntRange(0, 60).Draw(rt, "extra_entries"); i++ {
			other.History = append(other.History, store.HistoryEntry{At: int64(i), Kind: "RENAMED"})
		}
		other.PaymentCount += rapid.IntRange(0, 9).Draw(rt, "more_payments")
		moved := NewView(other, now, false)
		if moved.AgeHours != view.AgeHours || moved.EligibleAt != view.EligibleAt || !reflect.DeepEqual(moved.Indicators, view.Indicators) {
			rt.Fatalf("history or payment count changed a derived field")
		}

		// The JSON has the documented keys, no payment fields and no null list.
		raw, err := json.Marshal(view)
		if err != nil {
			rt.Fatalf("marshal: %v", err)
		}
		text := string(raw)
		for _, banned := range []string{"payment_count", "first_payment", "version", "expires_at", `"indicators":null`, `"history"`} {
			if strings.Contains(text, banned) {
				rt.Fatalf("the view JSON holds %q: %s", banned, text)
			}
		}
		var keys map[string]json.RawMessage
		if err := json.Unmarshal(raw, &keys); err != nil {
			rt.Fatalf("unmarshal: %v", err)
		}
		for _, key := range []string{"beneficiary_id", "label", "identifier_masked", "added_at", "age_hours", "trust_level", "protection_level", "pressure_flag", "trust_eligible_at", "indicators"} {
			if _, ok := keys[key]; !ok {
				rt.Fatalf("the view JSON has no %q: %s", key, text)
			}
		}
		if _, has := keys["verified_at"]; has != (rec.VerifiedAt != nil) {
			rt.Fatalf("verified_at in the JSON is %v, record has it %v", has, rec.VerifiedAt != nil)
		}
	})
}

// Requirement 19.3: the history key appears only when the view was built with
// history and the record has some, newest first.
func TestViewHistoryOnlyWhenAsked(t *testing.T) {
	rec := store.BeneficiaryRecord{
		ID: strings.Repeat("b", 32), AddedAt: 100,
		History: []store.HistoryEntry{{At: 100, Kind: "ADDED"}, {At: 200, Kind: "RENAMED"}},
	}
	with, err := json.Marshal(NewView(rec, 300, true))
	if err != nil || !strings.Contains(string(with), `"history":[{"at":200,"kind":"RENAMED"},{"at":100,"kind":"ADDED"}]`) {
		t.Fatalf("view with history = %s, %v", with, err)
	}
	without, _ := json.Marshal(NewView(rec, 300, false))
	if strings.Contains(string(without), "history") {
		t.Fatalf("view without history = %s", without)
	}
	empty, _ := json.Marshal(NewView(store.BeneficiaryRecord{}, 0, false))
	if !strings.Contains(string(empty), `"indicators":[`) || strings.Contains(string(empty), "null") {
		t.Fatalf("an empty view = %s", empty)
	}
}
