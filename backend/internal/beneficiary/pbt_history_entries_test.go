package beneficiary

import (
	"testing"

	"pgregory.net/rapid"

	"github.com/RahulKumar1119/rukpay/backend/internal/store"
)

// fixedOrder is the order of Requirement 19.1, written out again here.
var fixedOrder = []string{
	"ADDED", "VERIFIED", "VERIFICATION_NOT_PASSED", "TRUSTED", "TRUST_REMOVED",
	"PROTECTION_RAISED", "PROTECTION_LOWERED", "RENAMED", "PAYMENT",
}

// rankOf is the position of kind in the fixed order, or -1.
func rankOf(kind string) int {
	for i, k := range fixedOrder {
		if k == kind {
			return i
		}
	}
	return -1
}

// trimTo keeps the last 50 entries.
func trimTo(list []store.HistoryEntry) []store.HistoryEntry {
	if len(list) > 50 {
		return append([]store.HistoryEntry(nil), list[len(list)-50:]...)
	}
	return list
}

// Feature: risk-intelligence, Property 23: History entries are complete, ordered and bounded
//
// For any run of changes, each request appends only the entries for what changed,
// in the fixed order, stamped with the one time of the request. Only a PAYMENT
// holds an amount. The list never holds more than 50 entries, they are the last 50
// appended, and the view lists them newest first.
//
// **Validates: Requirements 19.1, 19.2, 19.7**
func TestHistoryEntriesAreCompleteOrderedAndBounded(t *testing.T) {
	rapid.Check(t, func(rt *rapid.T) {
		rec := recordGen().Draw(rt, "record")
		rec.History = nil
		var model []store.HistoryEntry // every entry the model expects, newest last, trimmed to 50
		now := rec.AddedAt

		steps := rapid.IntRange(1, 120).Draw(rt, "steps")
		for i := 0; i < steps; i++ {
			now += rapid.Int64Range(0, WaitNormal).Draw(rt, "tick")
			before := snapshot(rec)
			var wantKinds []string
			var wantAmount int64

			switch rapid.SampledFrom([]string{"patch", "patch", "verify", "payment"}).Draw(rt, "op") {
			case "patch":
				req := patchGen().Draw(rt, "patch")
				next, refusal := ApplyPatch(rec, req, now)
				if refusal != nil {
					continue
				}
				wantKinds = refKinds(rec, refPatch(rec, req, now))
				rec = next
			case "verify":
				out := rapid.SampledFrom([]Outcome{OutcomePassed, OutcomeNotPassed}).Draw(rt, "outcome")
				rec = ApplyVerification(rec, out, now)
				if out == OutcomePassed {
					wantKinds = []string{"VERIFIED"}
				} else {
					wantKinds = []string{"VERIFICATION_NOT_PASSED"}
					if before.Trust == store.TrustTrusted {
						wantKinds = append(wantKinds, "TRUST_REMOVED")
					}
					if before.Protection == store.ProtectionStandard {
						wantKinds = append(wantKinds, "PROTECTION_RAISED")
					}
				}
			case "payment":
				wantAmount = rapid.Int64Range(1, 1_000_000).Draw(rt, "amount")
				rec = WithPayment(rec, now, wantAmount)
				wantKinds = []string{"PAYMENT"}
			}

			for _, kind := range wantKinds {
				entry := store.HistoryEntry{At: now, Kind: kind}
				if kind == "PAYMENT" {
					entry.AmountINR = wantAmount
				}
				model = append(model, entry)
			}
			model = trimTo(model)

			if len(rec.History) > 50 {
				rt.Fatalf("history has %d entries, want at most 50", len(rec.History))
			}
			if len(rec.History) != len(model) {
				rt.Fatalf("history has %d entries, model has %d", len(rec.History), len(model))
			}
			for j, entry := range rec.History {
				if entry != model[j] {
					rt.Fatalf("entry %d = %+v, want %+v", j, entry, model[j])
				}
				if rankOf(entry.Kind) < 0 {
					rt.Fatalf("entry %d has the unknown kind %q", j, entry.Kind)
				}
				if entry.Kind != "PAYMENT" && entry.AmountINR != 0 {
					rt.Fatalf("entry %d of kind %s holds an amount", j, entry.Kind)
				}
			}
			// The entries of this request are in the fixed order.
			appended := rec.History[len(rec.History)-min(len(wantKinds), len(rec.History)):]
			for j := 1; j < len(appended); j++ {
				if rankOf(appended[j-1].Kind) >= rankOf(appended[j].Kind) {
					rt.Fatalf("entries out of order: %+v", appended)
				}
			}
			if err := Check(rec); err != nil {
				rt.Fatalf("invariant broken: %v", err)
			}
		}

		// The view lists the same entries newest first.
		view := NewView(rec, now, true)
		if len(view.History) != len(rec.History) {
			rt.Fatalf("view has %d entries, record has %d", len(view.History), len(rec.History))
		}
		for j := range view.History {
			if view.History[j] != rec.History[len(rec.History)-1-j] {
				rt.Fatalf("view entry %d is not entry %d from the end", j, j)
			}
		}
		if got := NewView(rec, now, false); got.History != nil {
			rt.Fatalf("a view built without history carries %d entries", len(got.History))
		}
	})
}

// Requirement 19.1: Add appends one ADDED entry stamped with the time of the add.
func TestAddAppendsOneAddedEntry(t *testing.T) {
	e := newEnv()
	id := e.add(t, 3, false)
	rec := e.record(t, id)
	want := []store.HistoryEntry{{At: e.clock.Unix(), Kind: "ADDED"}}
	if len(rec.History) != 1 || rec.History[0] != want[0] {
		t.Fatalf("history = %+v, want %+v", rec.History, want)
	}
}
