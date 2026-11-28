package beneficiary

import (
	"context"
	"reflect"
	"testing"

	"pgregory.net/rapid"

	"github.com/RahulKumar1119/rukpay/backend/internal/store"
)

// allAnswers is the eight combinations of three answers.
func allAnswers() []Answers {
	var list []Answers
	for _, c := range []Answer{AnswerYes, AnswerNo} {
		for _, a := range []Answer{AnswerYes, AnswerNo} {
			for _, s := range []Answer{AnswerYes, AnswerNo} {
				list = append(list, Answers{Coercion: c, Acquaintance: a, Secrecy: s})
			}
		}
	}
	return list
}

// seeded returns an env whose store holds rec, with the clock at now.
func seeded(tb rapid.TB, rec store.BeneficiaryRecord, now int64) *env {
	tb.Helper()
	e := newEnv()
	e.clock.AdvanceSeconds(now - e.clock.Unix())
	if err := e.mem.CreateBeneficiary(context.Background(), store.PayerKey, rec); err != nil {
		tb.Fatalf("seed: %v", err)
	}
	return e
}

// Feature: risk-intelligence, Property 25: Verification depends only on the outcome
//
// Of the eight answer combinations exactly one, no, yes, no, passes. Two requests
// with different answers and the same outcome, on equal records at the same time,
// leave equal records and get the same message. A pass sets the verified time and
// nothing else. A fail sets the flag, takes trust away, puts extra care on, and
// leaves the verified time alone. A repeated pass sets the time again.
//
// **Validates: Requirements 17.1, 17.2, 17.3, 17.5, 17.6, 17.10**
func TestVerificationDependsOnlyOnOutcome(t *testing.T) {
	rapid.Check(t, func(rt *rapid.T) {
		ctx := context.Background()
		rec := recordGen().Draw(rt, "record")
		rec.ID = "0123456789abcdef0123456789abcdef"
		now := rapid.Int64Range(rec.AddedAt, rec.AddedAt+2*WaitPressure).Draw(rt, "now")
		first := rapid.SampledFrom(allAnswers()).Draw(rt, "first")
		second := rapid.SampledFrom(allAnswers()).Draw(rt, "second")

		passes := first.Coercion == AnswerNo && first.Acquaintance == AnswerYes && first.Secrecy == AnswerNo
		if (Classify(first) == OutcomePassed) != passes {
			rt.Fatalf("Classify(%+v) = %s", first, Classify(first))
		}

		a, b := seeded(rt, rec, now), seeded(rt, rec, now)
		resA, errA := a.svc.Verify(ctx, rec.ID, first)
		resB, errB := b.svc.Verify(ctx, rec.ID, second)
		if errA != nil || errB != nil {
			rt.Fatalf("Verify errors: %v, %v", errA, errB)
		}
		after := a.record(rt, rec.ID)

		if Classify(first) == Classify(second) {
			if !reflect.DeepEqual(after, b.record(rt, rec.ID)) {
				rt.Fatalf("equal outcomes left different records")
			}
			if resA.Message != resB.Message || !reflect.DeepEqual(resA.View, resB.View) {
				rt.Fatalf("equal outcomes gave different answers")
			}
		}

		before := snapshot(rec)
		if resA.Outcome == OutcomePassed {
			if resA.Message != "" {
				rt.Fatalf("a pass carries the message %q", resA.Message)
			}
			if after.VerifiedAt == nil || *after.VerifiedAt != now {
				rt.Fatalf("verified time = %v, want %d", after.VerifiedAt, now)
			}
			if after.Trust != before.Trust || after.Protection != before.Protection || after.PressureFlag != before.PressureFlag {
				rt.Fatalf("a pass changed trust, protection or the flag")
			}
			last := after.History[len(after.History)-1]
			if last.Kind != "VERIFIED" || last.At != now {
				rt.Fatalf("last entry = %+v, want VERIFIED at %d", last, now)
			}
		} else {
			if resA.Message != msgNotPassed {
				rt.Fatalf("message = %q, want the fixed text", resA.Message)
			}
			if !after.PressureFlag || after.Trust != store.TrustNew || after.Protection != store.ProtectionExtraCare {
				rt.Fatalf("a fail left %+v", after)
			}
			if !reflect.DeepEqual(after.VerifiedAt, before.VerifiedAt) {
				rt.Fatalf("a fail changed the verified time")
			}
			want := []string{"VERIFICATION_NOT_PASSED"}
			if before.Trust == store.TrustTrusted {
				want = append(want, "TRUST_REMOVED")
			}
			if before.Protection == store.ProtectionStandard {
				want = append(want, "PROTECTION_RAISED")
			}
			tail := after.History[len(after.History)-len(want):]
			for i, kind := range want {
				if tail[i].Kind != kind || tail[i].At != now {
					rt.Fatalf("entry %d = %+v, want %s at %d", i, tail[i], kind, now)
				}
			}
		}
		if err := Check(after); err != nil {
			rt.Fatalf("invariant broken: %v", err)
		}
		if after.Version != rec.Version+1 {
			rt.Fatalf("version = %d, want %d", after.Version, rec.Version+1)
		}
		// Nothing about the answers is stored.
		if after.AddedAt != rec.AddedAt || after.Label != rec.Label || after.IdentifierMasked != rec.IdentifierMasked {
			rt.Fatalf("a verification changed another field")
		}
	})
}

// Requirement 17.6: a second pass replaces the verified time and appends a second
// VERIFIED entry.
func TestRepeatedPassMovesVerifiedTime(t *testing.T) {
	e := newEnv()
	id := e.add(t, 4, false)
	e.verified(t, id)
	first := *e.record(t, id).VerifiedAt
	e.clock.AdvanceSeconds(90)
	e.verified(t, id)
	rec := e.record(t, id)
	if *rec.VerifiedAt != first+90 {
		t.Fatalf("verified time = %d, want %d", *rec.VerifiedAt, first+90)
	}
	count := 0
	for _, entry := range rec.History {
		if entry.Kind == "VERIFIED" {
			count++
		}
	}
	if count != 2 {
		t.Fatalf("VERIFIED entries = %d, want 2", count)
	}
}
