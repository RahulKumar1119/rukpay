package beneficiary

import (
	"reflect"
	"testing"

	"pgregory.net/rapid"

	"github.com/RahulKumar1119/rukpay/backend/internal/store"
)

// patchGen draws a PATCH with any mix of the three properties and a context.
func patchGen() *rapid.Generator[PatchRequest] {
	return rapid.Custom(func(t *rapid.T) PatchRequest {
		var req PatchRequest
		if rapid.Bool().Draw(t, "has_label") {
			req.Label = ptr(rapid.SampledFrom([]string{"Aunt", "Auntie", "New name"}).Draw(t, "label"))
		}
		if rapid.Bool().Draw(t, "has_trust") {
			req.Trust = ptr(trustGen().Draw(t, "trust"))
		}
		if rapid.Bool().Draw(t, "has_protection") {
			req.Protection = ptr(protectionGen().Draw(t, "protection"))
		}
		req.Pressure = rapid.Bool().Draw(t, "pressure")
		return req
	})
}

// refOutcome is what the reference model says a PATCH does.
type refOutcome struct {
	refused    bool
	cause      Cause
	field      string
	label      string
	trust      store.TrustLevel
	protection store.ProtectionLevel
}

// refPatch is the transition table of the design written out a second time, as a
// flat decision list, with no code shared with ApplyPatch.
func refPatch(rec store.BeneficiaryRecord, req PatchRequest, now int64) refOutcome {
	out := refOutcome{label: rec.Label, trust: rec.Trust, protection: rec.Protection}
	if req.Label != nil {
		out.label = *req.Label
	}
	if req.Trust != nil && *req.Trust == store.TrustNew {
		out.trust, out.protection = store.TrustNew, store.ProtectionExtraCare
	}
	if req.Trust != nil && *req.Trust == store.TrustTrusted {
		wait := int64(72 * 3600)
		if rec.PressureFlag {
			wait = 168 * 3600
		}
		if rec.VerifiedAt == nil {
			return refOutcome{refused: true, cause: "not_verified", field: "trust_level"}
		}
		if now < rec.AddedAt+wait {
			return refOutcome{refused: true, cause: "waiting", field: "trust_level"}
		}
		if req.Pressure {
			return refOutcome{refused: true, cause: "pressure", field: "trust_level"}
		}
		if out.trust == store.TrustNew {
			out.trust, out.protection = store.TrustTrusted, store.ProtectionStandard
		}
	}
	if req.Protection != nil && *req.Protection == store.ProtectionExtraCare {
		out.protection = store.ProtectionExtraCare
	}
	if req.Protection != nil && *req.Protection == store.ProtectionStandard {
		if req.Pressure {
			return refOutcome{refused: true, cause: "pressure", field: "protection_level"}
		}
		if out.trust == store.TrustNew {
			return refOutcome{refused: true, cause: "standard_needs_trust", field: "protection_level"}
		}
		out.protection = store.ProtectionStandard
	}
	return out
}

// refKinds is the list of history kinds one PATCH should append, in the fixed
// order of Requirement 19.1, from the net change.
func refKinds(rec store.BeneficiaryRecord, out refOutcome) []string {
	var kinds []string
	if rec.Trust == store.TrustNew && out.trust == store.TrustTrusted {
		kinds = append(kinds, "TRUSTED")
	}
	if rec.Trust == store.TrustTrusted && out.trust == store.TrustNew {
		kinds = append(kinds, "TRUST_REMOVED")
	}
	if rec.Protection == store.ProtectionStandard && out.protection == store.ProtectionExtraCare {
		kinds = append(kinds, "PROTECTION_RAISED")
	}
	if rec.Protection == store.ProtectionExtraCare && out.protection == store.ProtectionStandard {
		kinds = append(kinds, "PROTECTION_LOWERED")
	}
	if rec.Label != out.label {
		kinds = append(kinds, "RENAMED")
	}
	return kinds
}

// snapshot copies a record so a test can tell whether a rule changed its input.
func snapshot(rec store.BeneficiaryRecord) store.BeneficiaryRecord { return copyRecord(rec) }

// Feature: risk-intelligence, Property 21: Trust changes follow the transition table
//
// ApplyPatch agrees with an independent reference model for every record, request
// and time, including the second before and the second of each waiting period. A
// refusal returns no record. A change leaves both invariants true and appends
// exactly the entries for what changed.
//
// **Validates: Requirements 15.5, 15.6, 16.1, 16.2, 16.3, 16.4, 16.6, 16.7, 16.8, 16.9, 16.11, 16.12, 16.16**
func TestApplyPatchFollowsTransitionTable(t *testing.T) {
	rapid.Check(t, func(rt *rapid.T) {
		rec := recordGen().Draw(rt, "record")
		req := patchGen().Draw(rt, "request")
		now := nowGen(rec).Draw(rt, "now")
		before := snapshot(rec)

		got, refusal := ApplyPatch(rec, req, now)
		want := refPatch(rec, req, now)

		if !reflect.DeepEqual(rec, before) {
			rt.Fatalf("ApplyPatch changed its input record")
		}
		if want.refused {
			if refusal == nil {
				rt.Fatalf("ApplyPatch granted %+v on %+v at %d, want a %s refusal", req, rec, now, want.cause)
			}
			if refusal.Cause != want.cause || refusal.Field != want.field {
				rt.Fatalf("refusal = %+v, want cause %s field %s", *refusal, want.cause, want.field)
			}
			if !reflect.DeepEqual(got, store.BeneficiaryRecord{}) {
				rt.Fatalf("a refusal returned a record: %+v", got)
			}
			return
		}
		if refusal != nil {
			rt.Fatalf("ApplyPatch refused %+v on %+v at %d with %+v, want a change", req, rec, now, *refusal)
		}
		if got.Label != want.label || got.Trust != want.trust || got.Protection != want.protection {
			rt.Fatalf("got label %q trust %s protection %s, want %q %s %s", got.Label, got.Trust, got.Protection, want.label, want.trust, want.protection)
		}
		if err := Check(got); err != nil {
			rt.Fatalf("invariant broken after %+v: %v", req, err)
		}
		// Nothing outside the three properties moves (Requirements 16.7 and 16.11).
		if got.AddedAt != rec.AddedAt || got.PressureFlag != rec.PressureFlag || !reflect.DeepEqual(got.VerifiedAt, rec.VerifiedAt) {
			rt.Fatalf("a PATCH changed the added time, the flag or the verified time")
		}
		if got.IdentifierMasked != rec.IdentifierMasked || got.ID != rec.ID || got.PaymentCount != rec.PaymentCount {
			rt.Fatalf("a PATCH changed the identifier, the id or the payment count")
		}
		wantKinds := refKinds(rec, want)
		tail := got.History
		if len(tail) > len(wantKinds) {
			tail = tail[len(tail)-len(wantKinds):]
		}
		if len(wantKinds) == 0 {
			if len(got.History) != len(rec.History) {
				rt.Fatalf("a PATCH with no change appended %d entries", len(got.History)-len(rec.History))
			}
			return
		}
		for i, kind := range wantKinds {
			if tail[i].Kind != kind || tail[i].At != now || tail[i].AmountINR != 0 {
				rt.Fatalf("entry %d = %+v, want kind %s at %d", i, tail[i], kind, now)
			}
		}
	})
}

// Requirement 16.3: one second before the waiting period ends the grant is
// refused, and at that second it is granted, for both lengths of the period.
func TestWaitingPeriodBoundary(t *testing.T) {
	for _, pressure := range []bool{false, true} {
		wait := WaitNormal
		if pressure {
			wait = WaitPressure
		}
		rec := store.BeneficiaryRecord{
			AddedAt: 1_000_000, VerifiedAt: ptr(int64(1_000_001)), PressureFlag: pressure,
			Trust: store.TrustNew, Protection: store.ProtectionExtraCare,
		}
		ask := PatchRequest{Trust: ptr(store.TrustTrusted)}

		if _, refusal := ApplyPatch(rec, ask, rec.AddedAt+wait-1); refusal == nil || refusal.Cause != CauseWaiting {
			t.Errorf("pressure=%v: one second early gave %v, want a waiting refusal", pressure, refusal)
		}
		got, refusal := ApplyPatch(rec, ask, rec.AddedAt+wait)
		if refusal != nil {
			t.Fatalf("pressure=%v: at the boundary gave %v, want a grant", pressure, refusal)
		}
		if got.Trust != store.TrustTrusted || got.Protection != store.ProtectionStandard {
			t.Errorf("pressure=%v: grant left trust %s protection %s, want TRUSTED STANDARD", pressure, got.Trust, got.Protection)
		}
		// Asking for extra care in the same request keeps it (Requirement 16.6).
		keep, refusal := ApplyPatch(rec, PatchRequest{Trust: ptr(store.TrustTrusted), Protection: ptr(store.ProtectionExtraCare)}, rec.AddedAt+wait)
		if refusal != nil || keep.Trust != store.TrustTrusted || keep.Protection != store.ProtectionExtraCare {
			t.Errorf("pressure=%v: grant with extra care = %+v, %v", pressure, keep, refusal)
		}
	}
}

// Requirement 16.16: a request that fails for several reasons gets the first one
// in the fixed order.
func TestRefusalOrder(t *testing.T) {
	rec := store.BeneficiaryRecord{AddedAt: 1_000_000, Trust: store.TrustNew, Protection: store.ProtectionExtraCare}
	both := PatchRequest{Trust: ptr(store.TrustTrusted), Protection: ptr(store.ProtectionStandard), Pressure: true}
	_, r := ApplyPatch(rec, both, rec.AddedAt)
	if r == nil || r.Cause != CauseNotVerified {
		t.Fatalf("refusal = %v, want not_verified first", r)
	}
	rec.VerifiedAt = ptr(int64(1_000_001))
	if _, r = ApplyPatch(rec, both, rec.AddedAt); r == nil || r.Cause != CauseWaiting {
		t.Fatalf("refusal = %v, want waiting second", r)
	}
	if _, r = ApplyPatch(rec, both, rec.AddedAt+WaitNormal); r == nil || r.Cause != CausePressure || r.Field != FieldTrustLevel {
		t.Fatalf("refusal = %v, want pressure on trust_level third", r)
	}
	calm := PatchRequest{Protection: ptr(store.ProtectionStandard)}
	if _, r = ApplyPatch(rec, calm, rec.AddedAt); r == nil || r.Cause != CauseStandardNeedsTrust || r.Field != FieldProtectionLevel {
		t.Fatalf("refusal = %v, want standard_needs_trust last", r)
	}
}
