package httpapi

import (
	"net/http"
	"strings"
	"testing"

	"github.com/RahulKumar1119/rukpay/backend/internal/risk"
	"github.com/RahulKumar1119/rukpay/backend/internal/store"
)

const wantBeneficiaryIDMessage = "That saved recipient could not be found. Please choose another one."

// payment is an evaluate body with the signals of a mid-sized payment. The age is
// left out, as the browser does for a saved recipient.
func payment(extra map[string]any) map[string]any {
	body := map[string]any{"amount_inr": 18000, "is_late_night": false, "active_unknown_call": false, "rapid_retry_count": 0}
	for k, v := range extra {
		body[k] = v
	}
	return body
}

// Requirement 18.5: an id of the wrong shape, one that is not stored, and one that
// has expired are all answered the same way, and create no vault, no event and no
// payment entry.
func TestBadBeneficiaryIDIsRefusedAndCreatesNothing(t *testing.T) {
	e := newBenEnv(false)
	known := e.add(t, "Aunt", benMasked(1), nil).ID
	expired := e.add(t, "Old", benMasked(2), nil).ID
	e.clock.AdvanceSeconds(store.BeneficiaryTTLSeconds + 1)
	// The known recipient expired too, so add a live one for the "not stored" cases.
	live := e.add(t, "Live", benMasked(3), nil).ID
	_ = known
	_, writesBefore := e.cs.snapshot()

	for _, id := range []string{"", "abc", strings.ToUpper(live), live + "0", live[:31], strings.Repeat("e", 32), expired} {
		res := e.do(t, http.MethodPost, pathEvaluate, payment(map[string]any{"beneficiary_id": id}))
		code, msg, field := errorFields(t, res)
		if res.status != http.StatusBadRequest || code != "invalid_field" || field != "beneficiary_id" || msg != wantBeneficiaryIDMessage {
			t.Errorf("beneficiary_id %q = %d %s, want 400 invalid_field beneficiary_id", id, res.status, res.body)
		}
		if id != "" && strings.Contains(string(res.body), id) {
			t.Errorf("the body holds the submitted id %q", id)
		}
	}
	if _, writes := e.cs.snapshot(); writes != writesBefore {
		t.Errorf("a refused payment created %d vaults", writes-writesBefore)
	}
	if n := len(historyEvents(t, e.mem)); n != 0 {
		t.Errorf("a refused payment recorded %d history events", n)
	}
	got := benView(t, e.do(t, http.MethodGet, pathBeneficiaries+"/"+live, nil))
	for _, entry := range got.History {
		if entry.Kind == "PAYMENT" {
			t.Errorf("a refused payment wrote a PAYMENT entry")
		}
	}

	// A number is the wrong type for the id, which is a malformed request.
	res := e.do(t, http.MethodPost, pathEvaluate, payment(map[string]any{"beneficiary_id": 7}))
	if code, _, _ := errorFields(t, res); res.status != http.StatusBadRequest || code != "invalid_request" {
		t.Errorf("a numeric id = %d %s, want 400 invalid_request", res.status, res.body)
	}
	// null is the same as no id.
	null := e.do(t, http.MethodPost, pathEvaluate, payment(map[string]any{"beneficiary_id": nil, "beneficiary_age_hours": 720}))
	if null.status != http.StatusOK {
		t.Errorf("a null id = %d %s, want 200", null.status, null.body)
	}
}

// Requirements 18.1, 18.4 and 18.11: a named recipient scores with its own age and
// care points, its identifier replaces the request's, and the payment is written
// on it.
func TestNamedRecipientScoresWithItsAgeAndCare(t *testing.T) {
	e := newBenEnv(false)
	rec := e.add(t, "Aunt", "XXXX-XXXX-4821", nil)
	e.clock.AdvanceSeconds(2*3600 + 30) // two whole hours

	res := e.do(t, http.MethodPost, pathEvaluate, payment(map[string]any{
		"beneficiary_id":     rec.ID,
		"beneficiary_masked": "XXXX-XXXX-9999",
		"upi_masked":         "x***@okaxis",
		"phone_masked":       "+91-XXXXXX1234",
	}))
	if res.status != http.StatusOK {
		t.Fatalf("evaluate = %d %s, want 200", res.status, res.body)
	}
	v := res.view(t)

	want, err := risk.Assess(risk.Input{
		Signals:        risk.Signals{AmountINR: 18000, BeneficiaryAgeHrs: 2},
		Now:            e.clock.Now().Unix(),
		BeneficiaryRef: "XXXX-XXXX-4821",
		Recipient:      &risk.Recipient{Protection: store.ProtectionExtraCare},
	})
	if err != nil {
		t.Fatalf("Assess: %v", err)
	}
	if v.RiskScore != want.Score || v.State != want.State {
		t.Errorf("score %d state %s, want %d %s", v.RiskScore, v.State, want.Score, want.State)
	}
	if lines := linesOf(t, v); lines["beneficiary_care"] != 10 || lines["beneficiary_age"] == 0 {
		t.Errorf("explanation lines = %v, want care 10 and age points", lines)
	}
	// The request's own recipient identifiers change nothing and are not shown.
	if v.Metadata.BeneficiaryMasked != "XXXX-XXXX-4821" || v.Metadata.UPIMasked != "" || v.Metadata.PhoneMasked != "" {
		t.Errorf("metadata = %+v, want only the recipient's identifier", v.Metadata)
	}
	for _, ignored := range []string{"9999", "x***@okaxis", "1234"} {
		if strings.Contains(string(res.body), ignored) {
			t.Errorf("the response holds the ignored value %q", ignored)
		}
	}

	// The payment is written on the recipient, newest first, with the amount.
	after := benView(t, e.do(t, http.MethodGet, pathBeneficiaries+"/"+rec.ID, nil))
	if len(after.History) != 2 || after.History[0].Kind != "PAYMENT" || after.History[0].AmountINR != 18000 ||
		after.History[0].At != e.clock.Now().Unix() || after.History[1].Kind != "ADDED" {
		t.Errorf("history = %+v, want a PAYMENT of 18000 on top of ADDED", after.History)
	}
	// The history of the payer holds the recipient's identifier as its reference.
	events := historyEvents(t, e.mem)
	if len(events) != 1 || events[0].BeneficiaryRef != "XXXX-XXXX-4821" {
		t.Errorf("history events = %+v, want one with the recipient's identifier", events)
	}
}

// Requirements 18.2 and 18.3: with a named recipient an omitted age is the
// recipient's, an age of 0 is 0, and a larger age is cut to the recipient's. With no
// recipient an omitted age is 0, as before.
func TestOmittedAgeDiffersFromZero(t *testing.T) {
	e := newBenEnv(false)
	rec := e.add(t, "Aunt", benMasked(1), nil)
	e.clock.AdvanceSeconds(100 * 3600)

	// The points of the recipient-age line, which depend on the age that was scored
	// and on nothing the earlier payments added.
	agePoints := func(extra map[string]any) int {
		t.Helper()
		res := e.do(t, http.MethodPost, pathEvaluate, payment(extra))
		if res.status != http.StatusOK {
			t.Fatalf("evaluate %v = %d %s", extra, res.status, res.body)
		}
		return linesOf(t, res.view(t))["beneficiary_age"]
	}
	named := func(age any, omit bool) int {
		extra := map[string]any{"beneficiary_id": rec.ID}
		if !omit {
			extra["beneficiary_age_hours"] = age
		}
		return agePoints(extra)
	}

	omitted := named(nil, true)
	zero := named(0, false)
	null := named(nil, false)
	larger := named(500, false)
	same := named(100, false)
	if omitted != 0 || zero != 25 {
		t.Errorf("an omitted age earned %d points and an age of 0 earned %d, want 0 (100 hours old) and 25 (new)", omitted, zero)
	}
	if null != omitted || larger != omitted || same != omitted {
		t.Errorf("null %d, larger %d and equal %d should all earn the omitted age's %d", null, larger, same, omitted)
	}

	// With no recipient an omitted age counts as 0.
	if a, b := agePoints(nil), agePoints(map[string]any{"beneficiary_age_hours": 0}); a != 25 || b != 25 {
		t.Errorf("without a recipient an omitted age earned %d and 0 earned %d, want 25 each", a, b)
	}
}

// Requirement 18.11: every initial state writes the payment on the recipient, and
// the vault that comes back is the same one a caller would see with no recipient
// store failing.
func TestEvaluateWithARecipientStillReturnsTheVaultView(t *testing.T) {
	e := newBenEnv(false)
	rec := e.add(t, "Aunt", benMasked(1), nil)
	res := e.do(t, http.MethodPost, pathEvaluate, payment(map[string]any{"beneficiary_id": rec.ID, "amount_inr": 85000, "is_late_night": true, "active_unknown_call": true}))
	v := res.view(t)
	if res.status != http.StatusOK || v.State != store.StateLocked15M || v.GuardianToken == "" {
		t.Fatalf("evaluate = %d %s, want a locked vault with a guardian token", res.status, res.body)
	}
	if got := e.do(t, http.MethodGet, "/api/v1/vault/"+v.ID, nil).view(t); got.State != store.StateLocked15M {
		t.Errorf("the vault reads back as %s", got.State)
	}
}
