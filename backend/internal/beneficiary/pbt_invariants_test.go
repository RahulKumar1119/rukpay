package beneficiary

import (
	"context"
	"errors"
	"reflect"
	"testing"

	"pgregory.net/rapid"

	"github.com/RahulKumar1119/rukpay/backend/internal/store"
)

// opKind names one operation of a sequence.
type opKind int

const (
	opPatch opKind = iota
	opVerify
	opPayment
	opAdvance
)

// Feature: risk-intelligence, Property 22: The trust invariants hold after every operation
//
// For any run of 1 to 40 operations (PATCH, verification, payment and clock
// moves that land on and one second before each waiting period), a stored record
// never has standard care without trust or trust without a verified time. A
// refused request changes nothing, including the version and the history.
//
// **Validates: Requirements 16.10, 19.9, 27.8**
func TestInvariantsHoldAfterEveryOperation(t *testing.T) {
	rapid.Check(t, func(rt *rapid.T) {
		ctx := context.Background()
		e := newEnv()
		pressure := rapid.Bool().Draw(rt, "added_under_pressure")
		id := e.add(rt, 7, pressure)
		added := e.record(rt, id).AddedAt

		steps := rapid.IntRange(1, 40).Draw(rt, "steps")
		for i := 0; i < steps; i++ {
			before := e.record(rt, id)
			kind := rapid.SampledFrom([]opKind{opPatch, opPatch, opVerify, opPayment, opAdvance}).Draw(rt, "op")
			var err error
			switch kind {
			case opPatch:
				_, err = e.svc.Patch(ctx, id, patchGen().Draw(rt, "patch"))
			case opVerify:
				_, err = e.svc.Verify(ctx, id, Answers{
					Coercion:     rapid.SampledFrom([]Answer{AnswerYes, AnswerNo}).Draw(rt, "coercion"),
					Acquaintance: rapid.SampledFrom([]Answer{AnswerYes, AnswerNo}).Draw(rt, "acquaintance"),
					Secrecy:      rapid.SampledFrom([]Answer{AnswerYes, AnswerNo}).Draw(rt, "secrecy"),
				})
			case opPayment:
				next := WithPayment(before, e.clock.Unix(), rapid.Int64Range(1, 50_000).Draw(rt, "amount"))
				err = e.mem.ReplaceBeneficiary(ctx, store.PayerKey, id, before.Version, next)
			case opAdvance:
				target := rapid.SampledFrom([]int64{
					added + WaitNormal - 1, added + WaitNormal, added + WaitPressure - 1, added + WaitPressure,
				}).Draw(rt, "target")
				if now := e.clock.Unix(); target > now {
					e.clock.AdvanceSeconds(target - now)
				} else {
					e.clock.AdvanceSeconds(1)
				}
				continue
			}

			after := e.record(rt, id)
			if checkErr := Check(after); checkErr != nil {
				rt.Fatalf("step %d (op %d): %v; record %+v", i, kind, checkErr, after)
			}
			view, getErr := e.svc.Get(ctx, id)
			if getErr != nil {
				rt.Fatalf("Get = %v", getErr)
			}
			if view.Protection == store.ProtectionStandard && view.Trust != store.TrustTrusted {
				rt.Fatalf("the view shows standard care without trust: %+v", view)
			}
			var refusal *Refusal
			if errors.As(err, &refusal) {
				if !reflect.DeepEqual(before, after) {
					rt.Fatalf("a refused request changed the record:\nbefore %+v\nafter  %+v", before, after)
				}
				continue
			}
			if err != nil {
				rt.Fatalf("operation %d returned %v", kind, err)
			}
			if after.Version != before.Version+1 {
				rt.Fatalf("version %d after %d, want one more", after.Version, before.Version)
			}
			if after.AddedAt != before.AddedAt || after.IdentifierMasked != before.IdentifierMasked {
				rt.Fatalf("an operation changed the added time or the identifier")
			}
		}
	})
}
