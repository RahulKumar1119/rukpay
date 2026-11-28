package vault

import (
	"errors"
	"reflect"
	"testing"

	"pgregory.net/rapid"

	"github.com/RahulKumar1119/rukpay/backend/internal/store"
)

// Feature: risk-intelligence, Property 20: A payment updates the Beneficiary once
//
// For a payment that names a stored recipient and creates a vault, in any initial
// state, the recipient gains one payment: the count rises by 1, the first payment
// amount is set only when the count was 0, and one PAYMENT entry holds the time of
// the evaluation and the amount. The history keeps at most 50 entries, and
// nothing else about the recipient changes. A payment that names none, or whose
// vault is not created, changes no recipient.
//
// **Validates: Requirements 18.11, 18.13, 19.1**
func TestPaymentUpdatesTheBeneficiaryOnce(t *testing.T) {
	rapid.Check(t, func(rt *rapid.T) {
		e := newNamedEnv()
		spec := recipientSpecGen().Draw(rt, "recipient")
		before := e.seedRecipient(rt, spec)
		req := EvaluateRequest{Signals: signalsGen().Draw(rt, "signals"), BeneficiaryID: &before.ID}
		req.BeneficiaryAgeOmitted = rapid.Bool().Draw(rt, "omitted")
		if req.BeneficiaryAgeOmitted {
			req.BeneficiaryAgeHrs = 0
		}

		got := e.evaluate(req)
		if got.err != nil {
			rt.Fatalf("Evaluate = %v", got.err)
		}
		after := e.storedRecipient(rt, before.ID)

		if after.PaymentCount != before.PaymentCount+1 {
			rt.Fatalf("payment count = %d, want %d", after.PaymentCount, before.PaymentCount+1)
		}
		switch {
		case before.PaymentCount == 0:
			if after.FirstPaymentINR == nil || *after.FirstPaymentINR != req.AmountINR {
				rt.Fatalf("first payment = %v, want %d", after.FirstPaymentINR, req.AmountINR)
			}
		default:
			if !reflect.DeepEqual(after.FirstPaymentINR, before.FirstPaymentINR) {
				rt.Fatalf("first payment changed from %v to %v", before.FirstPaymentINR, after.FirstPaymentINR)
			}
		}

		// One PAYMENT entry, last, within the limit of 50.
		if len(after.History) > 50 {
			rt.Fatalf("history has %d entries, want at most 50", len(after.History))
		}
		last := after.History[len(after.History)-1]
		if last != (store.HistoryEntry{At: histEpoch(), Kind: "PAYMENT", AmountINR: req.AmountINR}) {
			rt.Fatalf("last entry = %+v, want a PAYMENT at %d for %d", last, histEpoch(), req.AmountINR)
		}
		payments := 0
		for _, entry := range after.History {
			if entry.Kind == "PAYMENT" {
				payments++
			}
		}
		if payments != 1 {
			rt.Fatalf("history holds %d PAYMENT entries, want 1 (it started with none)", payments)
		}
		kept := before.History
		if len(kept) > 49 {
			kept = kept[len(kept)-49:]
		}
		earlier := after.History[:len(after.History)-1]
		if len(earlier) != len(kept) {
			rt.Fatalf("the earlier entries went from %d to %d", len(kept), len(earlier))
		}
		for i := range kept {
			if earlier[i] != kept[i] {
				rt.Fatalf("earlier entry %d changed from %+v to %+v", i, kept[i], earlier[i])
			}
		}

		// Nothing else moved except the version, which the store raises.
		if after.Version != before.Version+1 {
			rt.Fatalf("version = %d, want %d", after.Version, before.Version+1)
		}
		same := before
		same.PaymentCount, same.FirstPaymentINR, same.History, same.Version, same.ExpiresAt =
			after.PaymentCount, after.FirstPaymentINR, after.History, after.Version, after.ExpiresAt
		if !reflect.DeepEqual(after, same) {
			rt.Fatalf("a payment changed another field:\nbefore %+v\nafter  %+v", before, after)
		}
		if e.ben.replaceCount() != 1 {
			rt.Fatalf("the service wrote the recipient %d times, want once", e.ben.replaceCount())
		}
	})
}

// Requirement 18.11: every initial state records the payment, and the amount in the
// entry is the request's, whatever the score.
func TestEveryInitialStateRecordsThePayment(t *testing.T) {
	cases := []struct {
		state store.VaultState
		req   EvaluateRequest
		age   int64 // hours since the recipient was added
	}{
		{store.StateInstantPass, EvaluateRequest{Signals: signalsInstantPass()}, 720},
		{store.StateRealityCheck, EvaluateRequest{Signals: signalsRealityCheck()}, 2},
		{store.StateLocked15M, EvaluateRequest{Signals: signalsLocked()}, 2},
	}
	for _, c := range cases {
		e := newNamedEnv()
		rec := e.seedRecipient(t, recipientSpec{n: 3, ageSeconds: c.age*3600 + 5, format: store.MaskAccount, protection: store.ProtectionStandard})
		req := c.req
		req.BeneficiaryID = &rec.ID
		req.BeneficiaryAgeOmitted = true
		req.BeneficiaryAgeHrs = 0
		got := e.evaluate(req)
		if got.err != nil || got.view.State != c.state {
			t.Fatalf("%s: Evaluate = %v state %s", c.state, got.err, got.view.State)
		}
		after := e.storedRecipient(t, rec.ID)
		if after.PaymentCount != 1 || after.History[len(after.History)-1].Kind != "PAYMENT" {
			t.Errorf("%s: the payment was not recorded: %+v", c.state, after)
		}
	}
}

// Requirement 18.11: a payment whose vault is not created records nothing on the
// recipient.
func TestFailedVaultWriteRecordsNoPayment(t *testing.T) {
	e := newNamedEnv()
	rec := e.seedRecipient(t, recipientSpec{n: 3, ageSeconds: 7200, format: store.MaskPhone, protection: store.ProtectionExtraCare})
	e.vaults.failCreate = errors.New("vault store is down")

	got := e.evaluate(EvaluateRequest{Signals: signalsLocked(), BeneficiaryID: &rec.ID})

	if got.err == nil {
		t.Fatalf("Evaluate = nil, want the vault store's error")
	}
	if e.ben.replaceCount() != 0 || !reflect.DeepEqual(e.storedRecipient(t, rec.ID), rec) {
		t.Fatalf("a failed vault write still changed the recipient")
	}
	if len(e.stored(t)) != 0 {
		t.Fatalf("a failed vault write still recorded a history event")
	}
}
