package vault

import (
	"errors"
	"reflect"
	"testing"

	"pgregory.net/rapid"

	"github.com/RahulKumar1119/rukpay/backend/internal/risk"
	"github.com/RahulKumar1119/rukpay/backend/internal/store"
)

// hasCare reports whether an Explanation has a beneficiary_care line.
func hasCare(v View) bool {
	if v.Explanation == nil {
		return false
	}
	for _, c := range *v.Explanation {
		if c.Signal == risk.SignalBeneficiaryCare {
			return true
		}
	}
	return false
}

// namedRequest draws a request that names rec.
func namedRequest(rt *rapid.T, rec store.BeneficiaryRecord) EvaluateRequest {
	req := pooledIdentifiersGen().Draw(rt, "identifiers")
	req.Signals = signalsGen().Draw(rt, "signals")
	req.BeneficiaryID = &rec.ID
	req.BeneficiaryAgeOmitted = rapid.Bool().Draw(rt, "omitted")
	if req.BeneficiaryAgeOmitted {
		req.BeneficiaryAgeHrs = 0
	}
	return req
}

// Feature: risk-intelligence, Property 17: Every failure path gives today's result
//
// A recipient that cannot be read, for any reason other than not found, never
// stops the payment: it is scored from the request's own values with no care
// points, the vault is created, no error is returned and no payment entry is
// written. A payment entry that cannot be written, that loses a race or whose
// recipient was removed or expired after it was read leaves the vault exactly as a
// successful write would, and the recipient as it was.
//
// **Validates: Requirements 12.11, 18.10, 18.12**
func TestFailedRecipientReadScoresFromTheRequest(t *testing.T) {
	rapid.Check(t, func(rt *rapid.T) {
		e := newNamedEnv()
		rec := e.seedRecipient(rt, recipientSpecGen().Draw(rt, "recipient"))
		req := namedRequest(rt, rec)
		e.ben.getErr = failureGen().Filter(func(err error) bool { return !errors.Is(err, store.ErrNotFound) }).Draw(rt, "read_error")

		got := e.evaluate(req)
		if got.err != nil {
			rt.Fatalf("Evaluate = %v, want nil: a failed read must not fail the payment", got.err)
		}
		// The request's values count, as if no id had been named.
		want, err := risk.Assess(risk.Input{Signals: req.Signals, Now: histEpoch(), BeneficiaryRef: wantRef(req)})
		if err != nil {
			rt.Fatalf("Assess: %v", err)
		}
		if got.view.RiskScore != want.Score || got.view.State != want.State {
			rt.Fatalf("score %d state %s, want %d %s", got.view.RiskScore, got.view.State, want.Score, want.State)
		}
		if hasCare(got.view) {
			rt.Fatalf("a payment whose recipient could not be read earned care points")
		}
		if e.ben.replaceCount() != 0 {
			rt.Fatalf("a payment entry was written for a recipient that was never read")
		}
		if !reflect.DeepEqual(e.storedRecipient(rt, rec.ID), rec) {
			rt.Fatalf("the recipient changed")
		}
		stored := e.record(rt, got.view.ID)
		if stored.BeneficiaryMasked != req.BeneficiaryMasked || stored.UPIMasked != req.UPIMasked || stored.PhoneMasked != req.PhoneMasked {
			rt.Fatalf("the stored identifiers are not the request's")
		}
	})
}

// paymentFailure is one way in which the payment entry cannot be written.
type paymentFailure struct {
	name  string
	apply func(rt *rapid.T, e *namedEnv, rec store.BeneficiaryRecord)
	// kept is the recipient that must be stored afterwards, or nil for not found.
	kept func(e *namedEnv, rec store.BeneficiaryRecord) *store.BeneficiaryRecord
}

func paymentFailures() []paymentFailure {
	return []paymentFailure{
		{
			name: "store error",
			apply: func(rt *rapid.T, e *namedEnv, _ store.BeneficiaryRecord) {
				e.ben.replaceErr = failureGen().Draw(rt, "write_error")
			},
			kept: func(_ *namedEnv, rec store.BeneficiaryRecord) *store.BeneficiaryRecord { return &rec },
		},
		{
			name: "version conflict",
			apply: func(rt *rapid.T, e *namedEnv, rec store.BeneficiaryRecord) {
				e.ben.beforeReplace = func() {
					changed := rec
					changed.Label = "Changed elsewhere"
					if err := e.mem.ReplaceBeneficiary(contextBackground(), store.PayerKey, rec.ID, rec.Version, changed); err != nil {
						rt.Fatalf("competing write: %v", err)
					}
				}
			},
			kept: func(e *namedEnv, rec store.BeneficiaryRecord) *store.BeneficiaryRecord {
				cur, _ := e.mem.GetBeneficiary(contextBackground(), store.PayerKey, rec.ID)
				return &cur
			},
		},
		{
			name: "removed after the read",
			apply: func(rt *rapid.T, e *namedEnv, rec store.BeneficiaryRecord) {
				e.ben.beforeReplace = func() {
					if err := e.mem.DeleteBeneficiary(contextBackground(), store.PayerKey, rec.ID, rec.Version); err != nil {
						rt.Fatalf("competing delete: %v", err)
					}
				}
			},
			kept: func(*namedEnv, store.BeneficiaryRecord) *store.BeneficiaryRecord { return nil },
		},
		{
			name: "expired after the read",
			apply: func(rt *rapid.T, e *namedEnv, rec store.BeneficiaryRecord) {
				// Store the recipient again as if it had been written 30 days ago less
				// half an hour, so that it expires half an hour from now while the
				// vault, which lives an hour, does not.
				ctx := contextBackground()
				if err := e.mem.DeleteBeneficiary(ctx, store.PayerKey, rec.ID, rec.Version); err != nil {
					rt.Fatalf("delete before re-creating: %v", err)
				}
				back := int64(store.BeneficiaryTTLSeconds - 1800)
				e.clock.AdvanceSeconds(-back)
				if err := e.mem.CreateBeneficiary(ctx, store.PayerKey, rec); err != nil {
					rt.Fatalf("re-create: %v", err)
				}
				e.clock.AdvanceSeconds(back)
				e.ben.beforeReplace = func() { e.clock.AdvanceSeconds(1801) }
			},
			kept: func(*namedEnv, store.BeneficiaryRecord) *store.BeneficiaryRecord { return nil },
		},
	}
}

// vaultOf returns what a caller sees of an evaluation, without the random id and the
// token made from it.
func vaultOf(v View) View {
	v.ID, v.GuardianToken = "", ""
	return v
}

func TestFailedPaymentWriteLeavesTheVaultAsASuccessWould(t *testing.T) {
	rapid.Check(t, func(rt *rapid.T) {
		spec := recipientSpecGen().Draw(rt, "recipient")
		failure := rapid.SampledFrom(paymentFailures()).Draw(rt, "failure")

		// The result after a successful write.
		ok := newNamedEnv()
		okRec := ok.seedRecipient(rt, spec)
		req := namedRequest(rt, okRec)
		want := ok.evaluate(req)
		if want.err != nil {
			rt.Fatalf("Evaluate = %v", want.err)
		}

		// The same payment when the entry cannot be written.
		bad := newNamedEnv()
		badRec := bad.seedRecipient(rt, spec)
		failure.apply(rt, bad, badRec)
		got := bad.evaluate(req)
		if got.err != nil {
			rt.Fatalf("%s: Evaluate = %v, want nil", failure.name, got.err)
		}
		if !reflect.DeepEqual(vaultOf(got.view), vaultOf(want.view)) {
			rt.Fatalf("%s: the vault differs from the one after a successful write:\n got %+v\nwant %+v", failure.name, vaultOf(got.view), vaultOf(want.view))
		}
		// The vault is kept, and the recipient is as it was (or as the other writer left it).
		if _, err := bad.mem.Get(contextBackground(), got.view.ID); err != nil {
			rt.Fatalf("%s: the vault was not kept: %v", failure.name, err)
		}
		if bad.ben.replaceCount() != 1 {
			rt.Fatalf("%s: the service wrote the recipient %d times, want one try and no retry", failure.name, bad.ben.replaceCount())
		}
		kept := failure.kept(bad, badRec)
		cur, err := bad.mem.GetBeneficiary(contextBackground(), store.PayerKey, badRec.ID)
		switch {
		case kept == nil && !errors.Is(err, store.ErrNotFound):
			rt.Fatalf("%s: the recipient should be gone, got %+v, %v", failure.name, cur, err)
		case kept != nil && (err != nil || !reflect.DeepEqual(cur, *kept)):
			rt.Fatalf("%s: the recipient changed:\n got %+v (%v)\nwant %+v", failure.name, cur, err, *kept)
		}
	})
}

// Requirement 18.5 and 12.2: a recipient that is not stored is a refusal, and the
// read error that is not "not found" is not.
func TestNotFoundIsARefusalButAnotherErrorIsNot(t *testing.T) {
	e := newNamedEnv()
	rec := e.seedRecipient(t, recipientSpec{n: 2, ageSeconds: 100, format: store.MaskAccount, protection: store.ProtectionExtraCare})
	e.ben.getErr = store.ErrNotFound
	if got := e.evaluate(EvaluateRequest{Signals: signalsInstantPass(), BeneficiaryID: &rec.ID}); got.err != ErrInvalidBeneficiary {
		t.Fatalf("a not-found read gave %v, want ErrInvalidBeneficiary", got.err)
	}
	e.ben.getErr = errors.New("table unavailable")
	if got := e.evaluate(EvaluateRequest{Signals: signalsInstantPass(), BeneficiaryID: &rec.ID}); got.err != nil || got.view.ID == "" {
		t.Fatalf("another read error gave %v, want a vault", got.err)
	}
}
