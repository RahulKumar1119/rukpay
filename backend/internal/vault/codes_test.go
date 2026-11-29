package vault

import (
	"context"
	"reflect"
	"regexp"
	"strings"
	"testing"

	"pgregory.net/rapid"

	"github.com/RahulKumar1119/rukpay/backend/internal/store"
)

// The English words of each code, written out here on purpose and not read from
// messages.go. The tests below build the sentence back from the codes with this
// table and check it equals the sentence the service wrote, so the two cannot
// drift apart, and a code that is renamed or reworded fails here.
var englishParts = map[string]string{
	PartLargeAmount:      "a large amount",
	PartNewRecipient:     "a brand-new recipient",
	PartFairlyNew:        "a fairly new recipient",
	PartLateHour:         "the late hour",
	PartUnknownCall:      "an active unknown call",
	PartQuickRetries:     "several quick retries",
	PartFallback:         "a few unusual details",
	PartAnswerOnCall:     "you are on a call with someone claiming to be an official",
	PartAnswerSecret:     "you were asked to keep this payment secret",
	PartAnswerNotChecked: "this payment has not been checked independently yet",
	PartVelocity:         "several payments in a short time",
	PartDaily:            "many payments in one day",
	PartRepeat:           "repeated payments to the same recipient",
	PartDeviation:        "an amount well above your recent payments",
	PartCare:             "a recipient who needs extra care",
	PartPattern:          "small payments followed by a large one",
}

var englishShapes = map[string]string{
	CodeInstantPass:     "All clear. This payment looks like your usual kind of payment, so it can go ahead.",
	CodeCheckPassed:     "Thank you. Those answers look calm and clear, so this payment can go ahead.",
	CodeApproved:        "Thank you. Your family guardian has confirmed this payment, so it can go ahead.",
	CodeVetoed:          "This payment has been cancelled and your money stays where it is. If someone pressured you to pay, you can call the National Cybercrime Helpline on 1930.",
	CodeExpired:         "The 15-minute pause has finished. Please take a calm moment and confirm that you still want this payment to go ahead.",
	CodeReconfirmed:     "Thank you for confirming. This payment can go ahead.",
	CodeRealityCheck:    "Let's take a quick moment. Because of %s, please answer three short safety questions before this payment goes ahead.",
	CodeLocked:          "Take a breath. Because of %s, RukPay has placed a 15-minute safety pause on this payment so you have space to verify.",
	CodeLockedFromCheck: "Take a breath. Because %s, RukPay has placed a 15-minute safety pause on this payment so you have space to verify.",
}

// render builds the English sentence from a code and its parts, the way a client
// does in its own language: the parts are joined as "a", "a and b" or "a, b and c".
func render(tb rapid.TB, code string, parts []string) string {
	tb.Helper()
	shape, ok := englishShapes[code]
	if !ok {
		tb.Fatalf("no English shape for the code %q", code)
	}
	if !strings.Contains(shape, "%s") {
		if len(parts) != 0 {
			tb.Fatalf("the code %q takes no parts, got %v", code, parts)
		}
		return shape
	}
	words := make([]string, len(parts))
	for i, p := range parts {
		w, known := englishParts[p]
		if !known {
			tb.Fatalf("no English words for the part %q", p)
		}
		words[i] = w
	}
	joined := ""
	for i, w := range words {
		switch {
		case i == 0:
		case i == len(words)-1:
			joined += " and "
		default:
			joined += ", "
		}
		joined += w
	}
	return strings.Replace(shape, "%s", joined, 1)
}

// Feature: regional-languages, Property: the codes rebuild the reason.
// For any state, signals and explanation, the English sentence built from the
// code and the parts is the sentence the service writes.
func TestReasonCodesRebuildTheReason(t *testing.T) {
	states := []store.VaultState{
		store.StateInstantPass, store.StateRealityCheck, store.StateLocked15M,
		store.StateGuardianApproved, store.StateVetoed, store.StateExpired,
	}
	rapid.Check(t, func(rt *rapid.T) {
		state := rapid.SampledFrom(states).Draw(rt, "state")
		signals := signalsGen().Draw(rt, "signals")
		ex := explanationGen().Draw(rt, "explanation")
		code, parts := reasonDetails(state, signals, ex)
		want := reasonForExplained(state, signals, ex)
		if got := render(rt, code, parts); got != want {
			rt.Fatalf("state %s: built %q from %q and %v, want %q", state, got, code, parts, want)
		}
		gap := state == store.StateRealityCheck || state == store.StateLocked15M
		if gap && len(parts) == 0 {
			rt.Fatalf("state %s has a gap and no parts", state)
		}
		if !gap && len(parts) != 0 {
			rt.Fatalf("state %s has no gap and parts %v", state, parts)
		}
	})
}

// The same for a payment locked by the answers to the safety questions.
func TestAnswerReasonCodesRebuildTheReason(t *testing.T) {
	rapid.Check(t, func(rt *rapid.T) {
		a := answersGen().Draw(rt, "answers")
		parts := codes(answerParts(a))
		if got, want := render(rt, CodeLockedFromCheck, parts), reasonForAnswers(a); got != want {
			rt.Fatalf("answers %+v: built %q, want %q", a, got, want)
		}
	})
}

var codeShape = regexp.MustCompile(`^[a-z]+(_[a-z]+)*$`)

// The shipped codes are pinned by name, because a client has a translation for
// each. A code that changes is a change to the contract with every client.
func TestShippedReasonCodesDoNotChange(t *testing.T) {
	shapes := []string{CodeInstantPass, CodeCheckPassed, CodeApproved, CodeVetoed, CodeExpired, CodeReconfirmed, CodeRealityCheck, CodeLocked, CodeLockedFromCheck}
	if want := []string{"instant_pass", "check_passed", "approved", "vetoed", "expired", "reconfirmed", "reality_check", "locked", "locked_from_check"}; !reflect.DeepEqual(shapes, want) {
		t.Errorf("shape codes = %v, want %v", shapes, want)
	}
	parts := make([]string, 0, len(englishParts))
	for code := range englishParts {
		parts = append(parts, code)
	}
	for _, code := range append(append([]string{}, shapes...), parts...) {
		if !codeShape.MatchString(code) {
			t.Errorf("code %q is not lower-case snake case", code)
		}
	}
	if len(englishParts) != 16 {
		t.Errorf("there are %d part codes, want 16: a new one needs an English entry here and a translation slot", len(englishParts))
	}
}

// Through the service: every state a vault reaches carries its code, and a
// payment locked on arrival names its reasons.
func TestServiceWritesTheReasonCodesAtEveryStep(t *testing.T) {
	ctx := context.Background()
	e := newEnv(true)

	instant := e.create(t, signalsInstantPass())
	if instant.ReasonCode != CodeInstantPass || len(instant.ReasonParts) != 0 {
		t.Errorf("instant pass: code %q parts %v, want %q and none", instant.ReasonCode, instant.ReasonParts, CodeInstantPass)
	}

	rc := e.create(t, signalsRealityCheck())
	if rc.ReasonCode != CodeRealityCheck || !reflect.DeepEqual(rc.ReasonParts, []string{PartLargeAmount, PartNewRecipient}) {
		t.Errorf("reality check: code %q parts %v", rc.ReasonCode, rc.ReasonParts)
	}
	passed, err := e.svc.RealityCheck(ctx, rc.ID, Answers{Coercion: AnswerNo, Secrecy: AnswerNo, Verification: AnswerYes})
	if err != nil {
		t.Fatalf("RealityCheck = %v", err)
	}
	if passed.ReasonCode != CodeCheckPassed || len(passed.ReasonParts) != 0 {
		t.Errorf("check passed: code %q parts %v", passed.ReasonCode, passed.ReasonParts)
	}

	rc2 := e.create(t, signalsRealityCheck())
	locked, err := e.svc.RealityCheck(ctx, rc2.ID, Answers{Coercion: AnswerYes, Secrecy: AnswerYes, Verification: AnswerNo})
	if err != nil {
		t.Fatalf("RealityCheck = %v", err)
	}
	if want := []string{PartAnswerOnCall, PartAnswerSecret, PartAnswerNotChecked}; locked.ReasonCode != CodeLockedFromCheck || !reflect.DeepEqual(locked.ReasonParts, want) {
		t.Errorf("locked from the answers: code %q parts %v, want parts %v", locked.ReasonCode, locked.ReasonParts, want)
	}

	arrival := e.create(t, signalsLocked())
	if want := []string{PartLargeAmount, PartNewRecipient, PartLateHour, PartUnknownCall}; arrival.ReasonCode != CodeLocked || !reflect.DeepEqual(arrival.ReasonParts, want) {
		t.Errorf("locked on arrival: code %q parts %v, want parts %v", arrival.ReasonCode, arrival.ReasonParts, want)
	}

	if v := e.vaultIn(t, store.StateGuardianApproved); v.ReasonCode != CodeApproved {
		t.Errorf("approved: code %q, want %q", v.ReasonCode, CodeApproved)
	}
	if v := e.vaultIn(t, store.StateVetoed); v.ReasonCode != CodeVetoed {
		t.Errorf("vetoed: code %q, want %q", v.ReasonCode, CodeVetoed)
	}
	expired := e.vaultIn(t, store.StateExpired)
	if expired.ReasonCode != CodeExpired {
		t.Errorf("expired: code %q, want %q", expired.ReasonCode, CodeExpired)
	}
	again, err := e.svc.Reconfirm(ctx, expired.ID)
	if err != nil {
		t.Fatalf("Reconfirm = %v", err)
	}
	if again.ReasonCode != CodeReconfirmed || len(again.ReasonParts) != 0 {
		t.Errorf("reconfirmed: code %q parts %v", again.ReasonCode, again.ReasonParts)
	}
}

// The parts in a View are a copy, so a caller cannot change the stored ones.
func TestReasonPartsInAViewAreACopy(t *testing.T) {
	e := newEnv(false)
	v := e.create(t, signalsLocked())
	if len(v.ReasonParts) == 0 {
		t.Fatal("a locked payment has no reason parts")
	}
	v.ReasonParts[0] = "changed"
	got, err := e.svc.Get(context.Background(), v.ID)
	if err != nil {
		t.Fatalf("Get = %v", err)
	}
	if got.ReasonParts[0] != PartLargeAmount {
		t.Errorf("first part = %q after the caller changed its copy, want %q", got.ReasonParts[0], PartLargeAmount)
	}
}

// A record written before the codes existed reads with none, and its Reason is
// all there is.
func TestRecordWithoutCodesReadsWithoutThem(t *testing.T) {
	e := newEnv(false)
	v := e.create(t, signalsLocked())
	rec := e.record(t, v.ID)
	next := rec
	next.ReasonCode, next.ReasonParts = "", nil
	if err := e.mem.UpdateIf(context.Background(), v.ID, rec.State, next); err != nil {
		t.Fatalf("UpdateIf = %v", err)
	}
	got, err := e.svc.Get(context.Background(), v.ID)
	if err != nil {
		t.Fatalf("Get = %v", err)
	}
	if got.ReasonCode != "" || got.ReasonParts != nil || got.Reason == "" {
		t.Errorf("old record: code %q parts %v reason %q, want no codes and a reason", got.ReasonCode, got.ReasonParts, got.Reason)
	}
}
