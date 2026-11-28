package httpapi

import (
	"net/http"
	"reflect"
	"strings"
	"testing"

	"github.com/RahulKumar1119/rukpay/backend/internal/store"
	"github.com/RahulKumar1119/rukpay/backend/internal/vault"
)

// These tests guard what existed before saved recipients: the evaluate answer, the
// six older routes, the state machine and the three presets (Requirements 23.1 to
// 23.3, 23.6 and 9.9).

// sameVault reports whether two Views are the same payment outcome, ignoring the
// random id and the token that is made from it.
func sameVault(a, b vault.View) bool {
	a.ID, a.GuardianToken, b.ID, b.GuardianToken = "", "", "", ""
	return reflect.DeepEqual(a, b)
}

// With no new field, an empty history and no recipient, the evaluate answer is
// what it was: the same state, score, settled flag, remaining time, metadata and
// token, and the same keys.
func TestEvaluateAnswerIsUnchangedWithoutTheNewFields(t *testing.T) {
	for name, body := range map[string]map[string]any{
		"safe":   presetInstantPass(),
		"medium": presetRealityCheck(),
		"high":   presetLocked(),
	} {
		old := newTestEnv(false).do(t, http.MethodPost, pathEvaluate, body)
		now := newBenEnv(false).do(t, http.MethodPost, pathEvaluate, body)
		if old.status != http.StatusOK || now.status != http.StatusOK {
			t.Fatalf("%s: statuses %d and %d, want 200", name, old.status, now.status)
		}
		if !sameVault(old.view(t), now.view(t)) {
			t.Errorf("%s: with recipients and history switched on the view is\n %+v\nwant\n %+v", name, now.view(t), old.view(t))
		}
		if !reflect.DeepEqual(contractKeys(t, old.body), contractKeys(t, now.body)) {
			t.Errorf("%s: keys %v, want %v", name, contractKeys(t, now.body), contractKeys(t, old.body))
		}
		if (old.view(t).GuardianToken != "") != (now.view(t).GuardianToken != "") {
			t.Errorf("%s: the guardian token appears differently", name)
		}
	}
}

// The three presets keep their states, and their scores, after history and saved
// recipients exist, whatever was recorded before them (Requirement 23.6).
func TestPresetsKeepTheirStatesAfterHistoryAndRecipients(t *testing.T) {
	e := newBenEnv(false)
	// Saved recipients with every shape of care, and payments to some of them.
	for i := 0; i < 5; i++ {
		rec := e.add(t, "Friend", benMasked(i), map[string]any{"is_late_night": i%2 == 0})
		if i%2 == 1 {
			e.passCheck(t, rec.ID)
		}
		e.do(t, http.MethodPost, pathEvaluate, payment(map[string]any{"beneficiary_id": rec.ID, "amount_inr": 100 * (i + 1)}))
	}
	e.clock.AdvanceSeconds(3600 * 24 * 8) // the older payments are out of the window

	for _, tt := range []struct {
		name  string
		body  map[string]any
		state store.VaultState
		score int
	}{
		{"safe", presetInstantPass(), store.StateInstantPass, 0},
		{"medium", presetRealityCheck(), store.StateRealityCheck, 45},
		{"high", presetLocked(), store.StateLocked15M, 90},
	} {
		res := e.do(t, http.MethodPost, pathEvaluate, tt.body)
		v := res.view(t)
		if res.status != http.StatusOK || v.State != tt.state || v.RiskScore != tt.score {
			t.Errorf("%s preset = %d state %s score %d, want %s %d", tt.name, res.status, v.State, v.RiskScore, tt.state, tt.score)
		}
	}
}

// The six older routes keep their methods, statuses and codes.
func TestOlderRoutesKeepTheirMethodsStatusesAndCodes(t *testing.T) {
	e := newBenEnv(true)
	created := e.do(t, http.MethodPost, pathEvaluate, presetLocked())
	v := created.view(t)
	if created.status != http.StatusOK || v.State != store.StateLocked15M || v.RemainingSeconds != 900 {
		t.Fatalf("evaluate = %d %+v, want a locked vault with 900 seconds", created.status, v)
	}
	vaultURL := pathVaultBase + v.ID

	if res := e.do(t, http.MethodGet, vaultURL, nil); res.status != http.StatusOK || res.view(t).State != store.StateLocked15M {
		t.Errorf("GET vault = %d %s", res.status, res.body)
	}
	// An approve with no second tap asks for one.
	ask := e.do(t, http.MethodPost, vaultURL+"/guardian-action", map[string]any{"action": "APPROVE", "token": v.GuardianToken})
	if ask.status != http.StatusOK || !strings.Contains(string(ask.body), "CONFIRMATION_REQUIRED") {
		t.Errorf("guardian approve without confirmation = %d %s", ask.status, ask.body)
	}
	// A wrong token is a 403 with the same code as ever.
	if res := e.do(t, http.MethodPost, vaultURL+"/guardian-action", map[string]any{"action": "VETO", "token": "wrong"}); res.status != http.StatusForbidden || res.errorCode(t) != "forbidden" {
		t.Errorf("a wrong token = %d %s, want 403 forbidden", res.status, res.body)
	}
	// Fast-forward with demo mode on moves the lock to about three seconds.
	ff := e.do(t, http.MethodPost, vaultURL+"/demo-fast-forward", nil)
	if ff.status != http.StatusOK || ff.view(t).RemainingSeconds > 3 {
		t.Errorf("fast-forward = %d %s, want a lock of at most 3 seconds", ff.status, ff.body)
	}
	// Lazy expiry: after the lock has run out, the next read says EXPIRED.
	e.clock.AdvanceSeconds(10)
	if got := e.do(t, http.MethodGet, vaultURL, nil).view(t); got.State != store.StateExpired || !got.ReconfirmNeeded {
		t.Errorf("after the lock = %+v, want EXPIRED needing a reconfirmation", got)
	}
	// A reality check with both parts, or neither, is still a 400.
	if res := e.do(t, http.MethodPost, vaultURL+"/reality-check", map[string]any{}); res.status != http.StatusBadRequest || res.errorCode(t) != "invalid_request" {
		t.Errorf("an empty reality check = %d %s, want 400 invalid_request", res.status, res.body)
	}
	// Unknown vaults, wrong methods and bad bodies answer as before.
	unknown := pathVaultBase + "00000000000000000000000000000000"
	if res := e.do(t, http.MethodGet, unknown, nil); res.status != http.StatusNotFound || res.errorCode(t) != "not_found" {
		t.Errorf("an unknown vault = %d %s, want 404 not_found", res.status, res.body)
	}
	if res := e.do(t, http.MethodDelete, vaultURL, nil); res.status != http.StatusMethodNotAllowed || res.errorCode(t) != "method_not_allowed" {
		t.Errorf("DELETE of a vault = %d %s, want 405", res.status, res.body)
	}
	if res := e.raw(http.MethodPost, pathEvaluate, "not json"); res.status != http.StatusBadRequest || res.errorCode(t) != "invalid_request" {
		t.Errorf("a bad evaluate body = %d %s, want 400 invalid_request", res.status, res.body)
	}
	if res := e.do(t, http.MethodPost, pathEvaluate, map[string]any{"amount_inr": 0, "beneficiary_age_hours": 1}); res.status != http.StatusBadRequest || res.errorCode(t) != "invalid_field" {
		t.Errorf("an amount of 0 = %d %s, want 400 invalid_field", res.status, res.body)
	}
	if res := e.do(t, http.MethodPost, pathEvaluate, map[string]any{"amount_inr": 10, "beneficiary_age_hours": 1, "upi_masked": "rahul@okaxis"}); res.status != http.StatusBadRequest || res.errorCode(t) != "invalid_identifier" {
		t.Errorf("a raw UPI id = %d %s, want 400 invalid_identifier", res.status, res.body)
	}
	// The older routes are still the same six, and the stream route still answers.
	if res := e.do(t, http.MethodGet, "/api/v1/events/stream", nil); res.status != http.StatusBadRequest {
		t.Errorf("a stream with no vault_id = %d, want 400", res.status)
	}
}
