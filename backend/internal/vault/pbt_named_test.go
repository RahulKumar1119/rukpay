package vault

import (
	"reflect"
	"strings"
	"testing"

	"pgregory.net/rapid"

	"github.com/RahulKumar1119/rukpay/backend/internal/risk"
	"github.com/RahulKumar1119/rukpay/backend/internal/store"
)

// wantIdentifierField returns the three recipient fields of a stored vault for a
// named recipient: the identifier in the field of its format and "" elsewhere.
func wantIdentifierField(rec store.BeneficiaryRecord) (account, upi, phone string) {
	switch store.MaskedFormat(rec.IdentifierMasked) {
	case store.MaskUPI:
		return "", rec.IdentifierMasked, ""
	case store.MaskPhone:
		return "", "", rec.IdentifierMasked
	}
	return rec.IdentifierMasked, "", ""
}

// Feature: risk-intelligence, Property 19: A named Beneficiary sets the age and the identifier
//
// For a request that names a stored recipient, the age scored is the whole hours
// since it was added, never below 0, when the request sent none, and the smaller
// of that and the request's age when it sent one (a difference of 3599, 3600 and
// 3601 seconds, an age one below, equal to and one above, and a clock earlier than
// the added time are all drawn). The recipient's identifier is the reference and
// is stored in the field of its format, whatever masked identifiers the request
// held. The score, the state and the Explanation are those of risk.Assess for
// that age and that recipient.
//
// **Validates: Requirements 18.1, 18.2, 18.3, 18.4, 18.5**
func TestNamedRecipientSetsAgeAndIdentifier(t *testing.T) {
	rapid.Check(t, func(rt *rapid.T) {
		e := newNamedEnv()
		spec := recipientSpecGen().Draw(rt, "recipient")
		rec := e.seedRecipient(rt, spec)
		recAge := ageOf(rec)

		req := pooledIdentifiersGen().Draw(rt, "ignored_identifiers")
		req.Signals = signalsGen().Draw(rt, "signals")
		req.BeneficiaryID = &rec.ID
		req.BeneficiaryAgeOmitted = rapid.Bool().Draw(rt, "age_omitted")
		wantAge := recAge
		if req.BeneficiaryAgeOmitted {
			req.BeneficiaryAgeHrs = 0
		} else {
			req.BeneficiaryAgeHrs = rapid.OneOf(
				rapid.SampledFrom([]int64{0, recAge - 1, recAge, recAge + 1, 1_000_000}),
				rapid.Int64Range(0, 2000),
			).Draw(rt, "request_age")
			if req.BeneficiaryAgeHrs < 0 {
				req.BeneficiaryAgeHrs = 0
			}
			if req.BeneficiaryAgeHrs < wantAge {
				wantAge = req.BeneficiaryAgeHrs
			}
		}

		got := e.evaluate(req)
		if got.err != nil {
			rt.Fatalf("Evaluate = %v, want nil", got.err)
		}

		scored := req.Signals
		scored.BeneficiaryAgeHrs = wantAge
		want, err := risk.Assess(risk.Input{
			Signals:        scored,
			Now:            histEpoch(),
			BeneficiaryRef: rec.IdentifierMasked,
			Recipient:      recipientCare(rec),
		})
		if err != nil {
			rt.Fatalf("Assess: %v", err)
		}
		if got.view.RiskScore != want.Score || got.view.State != want.State {
			rt.Fatalf("score %d state %s, want %d %s (age %d, recipient age %d)",
				got.view.RiskScore, got.view.State, want.Score, want.State, wantAge, recAge)
		}
		if got.view.Explanation == nil || !reflect.DeepEqual(*got.view.Explanation, want.Explanation) {
			rt.Fatalf("explanation = %+v, want %+v", got.view.Explanation, want.Explanation)
		}

		// The identifier comes from the record, and the request's own are ignored.
		stored := e.record(rt, got.view.ID)
		account, upi, phone := wantIdentifierField(rec)
		if stored.BeneficiaryMasked != account || stored.UPIMasked != upi || stored.PhoneMasked != phone {
			rt.Fatalf("stored recipient fields = %q %q %q, want %q %q %q",
				stored.BeneficiaryMasked, stored.UPIMasked, stored.PhoneMasked, account, upi, phone)
		}
		if stored.PayerAccountMasked != req.PayerAccountMasked {
			rt.Fatalf("payer account = %q, want the request's %q", stored.PayerAccountMasked, req.PayerAccountMasked)
		}
		m := got.view.Metadata
		if m.BeneficiaryMasked != account || m.UPIMasked != upi || m.PhoneMasked != phone {
			rt.Fatalf("view metadata shows %+v, want only the recipient's identifier", m)
		}
		// The history event holds the recipient's identifier as its reference.
		appends := e.hist.appendCalls()
		if len(appends) != 1 || appends[0].ev.BeneficiaryRef != rec.IdentifierMasked {
			rt.Fatalf("history appends = %+v, want one with the reference %q", appends, rec.IdentifierMasked)
		}
	})
}

// Requirement 18.3: with no beneficiary_id nothing is read, and the request's age
// and identifiers count as before, so an omitted age is 0.
func TestNoBeneficiaryIDReadsNothing(t *testing.T) {
	rapid.Check(t, func(rt *rapid.T) {
		e := newNamedEnv()
		req := pooledIdentifiersGen().Draw(rt, "identifiers")
		req.Signals = signalsGen().Draw(rt, "signals")
		req.BeneficiaryAgeOmitted = rapid.Bool().Draw(rt, "omitted")
		if req.BeneficiaryAgeOmitted {
			req.BeneficiaryAgeHrs = 0
		}

		got := e.evaluate(req)
		if got.err != nil {
			rt.Fatalf("Evaluate = %v", got.err)
		}
		if e.ben.getCount() != 0 || e.ben.replaceCount() != 0 {
			rt.Fatalf("a payment with no beneficiary_id touched the beneficiary store")
		}
		want, err := risk.Assess(risk.Input{Signals: req.Signals, Now: histEpoch(), BeneficiaryRef: wantRef(req)})
		if err != nil {
			rt.Fatalf("Assess: %v", err)
		}
		if got.view.RiskScore != want.Score || got.view.State != want.State {
			rt.Fatalf("score %d state %s, want %d %s", got.view.RiskScore, got.view.State, want.Score, want.State)
		}
		stored := e.record(rt, got.view.ID)
		if stored.BeneficiaryMasked != req.BeneficiaryMasked || stored.UPIMasked != req.UPIMasked || stored.PhoneMasked != req.PhoneMasked {
			rt.Fatalf("a payment with no recipient changed its stored identifiers")
		}
	})
}

// Requirement 18.5: a wrongly shaped, unknown or expired id, or no beneficiary
// store, is one error, and no vault, no event and no payment entry is written.
func TestInvalidBeneficiaryIDCreatesNothing(t *testing.T) {
	e := newNamedEnv()
	rec := e.seedRecipient(t, recipientSpec{n: 5, ageSeconds: 7200, format: store.MaskAccount, protection: store.ProtectionExtraCare})
	upper := "ABCDEFABCDEFABCDEFABCDEFABCDEFAB"
	unknown := padID(4000)
	for _, bad := range []string{"", "abc", upper, rec.ID + "0", rec.ID[:31], "../" + rec.ID[3:], unknown} {
		bad := bad
		e.log.reset()
		got := e.evaluate(EvaluateRequest{Signals: signalsInstantPass(), BeneficiaryID: &bad})
		if got.err != ErrInvalidBeneficiary {
			t.Fatalf("Evaluate(%q) = %v, want ErrInvalidBeneficiary", bad, got.err)
		}
		if got.view.ID != "" || len(got.ops) != 0 {
			t.Fatalf("Evaluate(%q) wrote or read the store: %v", bad, got.ops)
		}
	}
	if e.ben.replaceCount() != 0 {
		t.Fatalf("a refused request wrote a payment entry")
	}
	if n := len(e.stored(t)); n != 0 {
		t.Fatalf("a refused request recorded %d history events", n)
	}

	// An expired recipient is not stored.
	e.clock.AdvanceSeconds(store.BeneficiaryTTLSeconds + 1)
	got := e.evaluate(EvaluateRequest{Signals: signalsInstantPass(), BeneficiaryID: &rec.ID})
	if got.err != ErrInvalidBeneficiary {
		t.Fatalf("Evaluate for an expired recipient = %v, want ErrInvalidBeneficiary", got.err)
	}

	// With no beneficiary store the feature is off, and the same error answers.
	off := newHistEnv(false)
	id := padID(1)
	res := off.evaluate(EvaluateRequest{Signals: signalsInstantPass(), BeneficiaryID: &id})
	if res.err != ErrInvalidBeneficiary || res.view.ID != "" {
		t.Fatalf("Evaluate with no beneficiary store = %v", res.err)
	}
}

// Requirement 12.5 and 18.4: the history event of a named payment holds the
// recipient's identifier, whatever the request's own identifiers were.
func TestNamedPaymentEventHoldsTheRecipientIdentifier(t *testing.T) {
	rapid.Check(t, func(rt *rapid.T) {
		e := newNamedEnv()
		spec := recipientSpecGen().Draw(rt, "recipient")
		rec := e.seedRecipient(rt, spec)
		req := pooledIdentifiersGen().Draw(rt, "identifiers")
		req.Signals = signalsGen().Draw(rt, "signals")
		req.BeneficiaryID = &rec.ID

		got := e.evaluate(req)
		if got.err != nil {
			rt.Fatalf("Evaluate = %v", got.err)
		}
		events := e.stored(rt)
		if len(events) != 1 || events[0].BeneficiaryRef != rec.IdentifierMasked || events[0].AmountINR != req.AmountINR {
			rt.Fatalf("events = %+v, want one with the reference %q and amount %d", events, rec.IdentifierMasked, req.AmountINR)
		}
	})
}

// Requirement 3.8 and 18.8: care for a recipient adds its own calm phrase to the
// reason of a payment that is held for questions or locked, and a recipient on
// standard care adds none.
func TestCarePhraseAppearsOnlyWithCarePoints(t *testing.T) {
	for _, tc := range []struct {
		protection store.ProtectionLevel
		wantPhrase bool
	}{
		{store.ProtectionExtraCare, true},
		{store.ProtectionStandard, false},
	} {
		e := newNamedEnv()
		rec := e.seedRecipient(t, recipientSpec{n: 2, ageSeconds: 2*3600 + 5, format: store.MaskAccount, protection: tc.protection})
		req := EvaluateRequest{Signals: signalsRealityCheck(), BeneficiaryID: &rec.ID, BeneficiaryAgeOmitted: true}
		req.BeneficiaryAgeHrs = 0
		got := e.evaluate(req)
		if got.err != nil {
			t.Fatalf("Evaluate = %v", got.err)
		}
		if has := strings.Contains(got.view.Reason, msgPhraseCare); has != tc.wantPhrase {
			t.Errorf("protection %s: reason %q contains the care phrase = %v, want %v", tc.protection, got.view.Reason, has, tc.wantPhrase)
		}
		if hasCare(got.view) != tc.wantPhrase {
			t.Errorf("protection %s: care line present = %v, want %v", tc.protection, hasCare(got.view), tc.wantPhrase)
		}
	}
}
