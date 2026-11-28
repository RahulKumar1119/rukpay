package httpapi

import (
	"context"
	"net/http"
	"reflect"
	"strings"
	"testing"

	"github.com/RahulKumar1119/rukpay/backend/internal/beneficiary"
	"github.com/RahulKumar1119/rukpay/backend/internal/store"
)

// The four "not ready" texts and the other fixed messages, written out here and
// not read from the code under test (Requirements 15.11 and 16.5).
const (
	wantNotVerified = "Please check this recipient first. Answer the three short questions before trusting them."
	wantWaiting     = "Trust is earned slowly. Please wait a little longer before trusting this recipient."
	wantPressure    = "Please make this change when you are calm and nobody is rushing you."
	wantStandard    = "Extra care stays on until this recipient is trusted."
	wantNotPassed   = "Thank you for being careful. RukPay will keep extra care on this recipient and wait longer before it can be trusted."
)

var viewKeys = []string{
	"added_at", "age_hours", "beneficiary_id", "identifier_masked", "indicators", "label",
	"pressure_flag", "protection_level", "trust_eligible_at", "trust_level",
}

func TestEachBeneficiaryRouteHasOneSuccess(t *testing.T) {
	e := newBenEnv(false)

	// POST: 201 and the View, without history and without verified_at.
	created := e.do(t, http.MethodPost, pathBeneficiaries, map[string]any{"label": "Aunt", "identifier_masked": "XXXX-XXXX-4821"})
	if created.status != http.StatusCreated {
		t.Fatalf("POST = %d %s, want 201", created.status, created.body)
	}
	if got := keysOf(t, created); !reflect.DeepEqual(got, viewKeys) {
		t.Errorf("POST keys = %v, want %v", got, viewKeys)
	}
	view := benView(t, created)
	if view.Trust != store.TrustNew || view.Protection != store.ProtectionExtraCare || !beneficiary.ValidID(view.ID) {
		t.Errorf("new recipient = %+v", view)
	}
	id := view.ID
	one := pathBeneficiaries + "/" + id

	// GET list: a bare array.
	list := e.do(t, http.MethodGet, pathBeneficiaries, nil)
	if list.status != http.StatusOK || !strings.HasPrefix(string(list.body), "[{") {
		t.Fatalf("GET list = %d %s, want a bare array", list.status, list.body)
	}

	// GET one: with history.
	got := e.do(t, http.MethodGet, one, nil)
	if got.status != http.StatusOK || !reflect.DeepEqual(keysOf(t, got), withKeys(viewKeys, "history")) {
		t.Errorf("GET one = %d keys %v", got.status, keysOf(t, got))
	}

	// PATCH: 200 and the View without history.
	patched := e.do(t, http.MethodPatch, one, map[string]any{"label": "Auntie"})
	if patched.status != http.StatusOK || benView(t, patched).Label != "Auntie" || !reflect.DeepEqual(keysOf(t, patched), viewKeys) {
		t.Errorf("PATCH = %d %s", patched.status, patched.body)
	}

	// Verification: PASSED has no message, NOT_PASSED has the fixed one.
	passed := e.do(t, http.MethodPost, one+"/verification", passingAnswers())
	if passed.status != http.StatusOK || !reflect.DeepEqual(keysOf(t, passed), []string{"beneficiary", "outcome"}) {
		t.Errorf("PASSED = %d %s", passed.status, passed.body)
	}
	notPassed := e.do(t, http.MethodPost, one+"/verification", failingAnswers())
	var np struct {
		Outcome string `json:"outcome"`
		Message string `json:"message"`
	}
	notPassed.json(t, &np)
	if notPassed.status != http.StatusOK || np.Outcome != "NOT_PASSED" || np.Message != wantNotPassed {
		t.Errorf("NOT_PASSED = %d %s", notPassed.status, notPassed.body)
	}
	if !reflect.DeepEqual(keysOf(t, notPassed), []string{"beneficiary", "message", "outcome"}) {
		t.Errorf("NOT_PASSED keys = %v", keysOf(t, notPassed))
	}

	// DELETE: 200 and a body with no label, identifier or history.
	removed := e.do(t, http.MethodDelete, one, nil)
	if removed.status != http.StatusOK || string(removed.body) != `{"removed":true}` {
		t.Errorf("DELETE = %d %s", removed.status, removed.body)
	}
	for _, method := range []string{http.MethodGet, http.MethodDelete} {
		again := e.do(t, method, one, nil)
		if code, _, _ := errorFields(t, again); again.status != http.StatusNotFound || code != "not_found" {
			t.Errorf("%s after DELETE = %d %s, want 404 not_found", method, again.status, again.body)
		}
	}
}

func TestListIsAnEmptyArrayAndOrderedByAddedTimeThenId(t *testing.T) {
	e := newBenEnv(false)
	if res := e.do(t, http.MethodGet, pathBeneficiaries, nil); res.status != http.StatusOK || string(res.body) != "[]" {
		t.Fatalf("empty list = %d %s, want 200 []", res.status, res.body)
	}
	first := e.add(t, "First", benMasked(1), nil)
	e.clock.AdvanceSeconds(60)
	second := e.add(t, "Second", benMasked(2), nil)
	var views []beneficiary.View
	e.do(t, http.MethodGet, pathBeneficiaries, nil).json(t, &views)
	if len(views) != 2 || views[0].ID != first.ID || views[1].ID != second.ID {
		t.Fatalf("list = %+v, want the earlier recipient first", views)
	}
	for _, v := range views {
		if v.History != nil {
			t.Errorf("the list carries history")
		}
	}
}

func TestAddErrorsNameTheFieldAtFault(t *testing.T) {
	e := newBenEnv(false)
	ok := "XXXX-XXXX-4821"
	cases := []struct {
		name  string
		body  map[string]any
		code  string
		field string
		msg   string
	}{
		{"long number in the label", map[string]any{"label": "Raj 12345", "identifier_masked": ok}, "invalid_field", "label",
			"Please use a short nickname of up to 40 characters, with no long number and no @ sign."},
		{"no label", map[string]any{"identifier_masked": ok}, "invalid_field", "label", ""},
		{"a raw account number", map[string]any{"label": "Raj", "identifier_masked": "123456789012"}, "invalid_field", "identifier_masked",
			"Please send the recipient in the protected format only."},
		{"no identifier", map[string]any{"label": "Raj"}, "invalid_field", "identifier_masked", ""},
		{"both at fault", map[string]any{"label": "", "identifier_masked": "9876543210"}, "invalid_field", "label", ""},
		{"label of the wrong type", map[string]any{"label": 7, "identifier_masked": ok}, "invalid_request", "", ""},
		{"switch of the wrong type", map[string]any{"label": "Raj", "identifier_masked": ok, "is_late_night": "yes"}, "invalid_request", "", ""},
	}
	for _, c := range cases {
		res := e.do(t, http.MethodPost, pathBeneficiaries, c.body)
		code, msg, field := errorFields(t, res)
		if res.status != http.StatusBadRequest || code != c.code || field != c.field {
			t.Errorf("%s: %d %s, want 400 %s field %q", c.name, res.status, res.body, c.code, c.field)
		}
		if c.msg != "" && msg != c.msg {
			t.Errorf("%s: message %q, want %q", c.name, msg, c.msg)
		}
	}
	var list []beneficiary.View
	e.do(t, http.MethodGet, pathBeneficiaries, nil).json(t, &list)
	if len(list) != 0 {
		t.Errorf("refused adds stored %d recipients", len(list))
	}
}

func TestAddDuplicateAndLimit(t *testing.T) {
	e := newBenEnv(false)
	e.add(t, "Aunt", "r***@okaxis", nil)

	dup := e.do(t, http.MethodPost, pathBeneficiaries, map[string]any{"label": "Someone else", "identifier_masked": "r***@okaxis"})
	code, msg, _ := errorFields(t, dup)
	if dup.status != http.StatusConflict || code != "duplicate_beneficiary" || msg != "That recipient is already on your list." {
		t.Errorf("duplicate = %d %s", dup.status, dup.body)
	}

	for i := 1; i < beneficiary.MaxBeneficiaries; i++ {
		e.add(t, "Friend", benMasked(i), nil)
	}
	full := e.do(t, http.MethodPost, pathBeneficiaries, map[string]any{"label": "One more", "identifier_masked": benMasked(9000)})
	code, msg, _ = errorFields(t, full)
	if full.status != http.StatusConflict || code != "beneficiary_limit" || msg != "Your list is full. Please remove a recipient before adding another." {
		t.Errorf("fifty-first = %d %s", full.status, full.body)
	}
}

func TestAddSetsThePressureFlagFromTheContext(t *testing.T) {
	e := newBenEnv(false)
	calm := e.add(t, "Calm", benMasked(1), nil)
	late := e.add(t, "Late", benMasked(2), map[string]any{"is_late_night": true})
	call := e.add(t, "Call", benMasked(3), map[string]any{"active_unknown_call": true})
	if calm.Pressure || !late.Pressure || !call.Pressure {
		t.Errorf("flags = %v %v %v, want false true true", calm.Pressure, late.Pressure, call.Pressure)
	}
}

func TestNotReadyHasOneTextForEachCause(t *testing.T) {
	e := newBenEnv(false)
	trust := map[string]any{"trust_level": "TRUSTED"}

	// No check passed yet.
	fresh := e.add(t, "Fresh", benMasked(1), nil)
	res := e.do(t, http.MethodPatch, pathBeneficiaries+"/"+fresh.ID, trust)
	assertNotReady(t, res, "trust_level", wantNotVerified)

	// Checked, but too soon.
	e.passCheck(t, fresh.ID)
	res = e.do(t, http.MethodPatch, pathBeneficiaries+"/"+fresh.ID, trust)
	assertNotReady(t, res, "trust_level", wantWaiting)

	// Long enough, but under pressure.
	e.clock.AdvanceSeconds(beneficiary.WaitNormal)
	res = e.do(t, http.MethodPatch, pathBeneficiaries+"/"+fresh.ID, map[string]any{"trust_level": "TRUSTED", "is_late_night": true})
	assertNotReady(t, res, "trust_level", wantPressure)

	// Standard care for a recipient that is not trusted.
	res = e.do(t, http.MethodPatch, pathBeneficiaries+"/"+fresh.ID, map[string]any{"protection_level": "STANDARD"})
	assertNotReady(t, res, "protection_level", wantStandard)

	// Calm, it works, and standard care then also refuses a pressured request.
	ok := e.do(t, http.MethodPatch, pathBeneficiaries+"/"+fresh.ID, trust)
	if ok.status != http.StatusOK || benView(t, ok).Trust != store.TrustTrusted || benView(t, ok).Protection != store.ProtectionStandard {
		t.Fatalf("grant = %d %s", ok.status, ok.body)
	}
	res = e.do(t, http.MethodPatch, pathBeneficiaries+"/"+fresh.ID, map[string]any{"protection_level": "STANDARD", "active_unknown_call": true})
	assertNotReady(t, res, "protection_level", wantPressure)

	// A refusal changes nothing, including the label asked for in the same request.
	res = e.do(t, http.MethodPatch, pathBeneficiaries+"/"+fresh.ID, map[string]any{"label": "Changed", "protection_level": "STANDARD", "is_late_night": true})
	assertNotReady(t, res, "protection_level", wantPressure)
	if got := benView(t, e.do(t, http.MethodGet, pathBeneficiaries+"/"+fresh.ID, nil)).Label; got != "Fresh" {
		t.Errorf("label = %q after a refused PATCH, want Fresh", got)
	}
}

func assertNotReady(t *testing.T, res reply, field, message string) {
	t.Helper()
	code, msg, f := errorFields(t, res)
	if res.status != http.StatusConflict || code != "not_ready" || f != field || msg != message {
		t.Errorf("response = %d %s, want 409 not_ready field %q message %q", res.status, res.body, field, message)
	}
}

func TestPatchValueErrors(t *testing.T) {
	e := newBenEnv(false)
	id := e.add(t, "Aunt", benMasked(1), nil).ID
	one := pathBeneficiaries + "/" + id
	cases := []struct {
		name  string
		body  string
		code  string
		field string
	}{
		{"nothing to change", `{}`, "invalid_request", ""},
		{"only the switches", `{"is_late_night": true}`, "invalid_request", ""},
		{"nulls only", `{"label": null, "trust_level": null}`, "invalid_request", ""},
		{"bad label", `{"label": "a@b"}`, "invalid_field", "label"},
		{"lower-case trust", `{"trust_level": "trusted"}`, "invalid_field", "trust_level"},
		{"unknown trust", `{"trust_level": "MAYBE"}`, "invalid_field", "trust_level"},
		{"bad protection", `{"protection_level": "extra_care"}`, "invalid_field", "protection_level"},
		{"switch as text", `{"label": "Raj", "is_late_night": "true"}`, "invalid_field", "is_late_night"},
		{"switch as null", `{"label": "Raj", "active_unknown_call": null}`, "invalid_field", "active_unknown_call"},
		{"switch as number", `{"label": "Raj", "active_unknown_call": 1}`, "invalid_field", "active_unknown_call"},
		{"first bad value wins", `{"label": "a@b", "trust_level": "x"}`, "invalid_field", "label"},
		{"trust before protection", `{"trust_level": "x", "protection_level": "y"}`, "invalid_field", "trust_level"},
		{"label of the wrong type", `{"label": 5}`, "invalid_request", ""},
		{"trust of the wrong type", `{"trust_level": true}`, "invalid_request", ""},
	}
	for _, c := range cases {
		res := e.raw(http.MethodPatch, one, c.body)
		code, _, field := errorFields(t, res)
		if res.status != http.StatusBadRequest || code != c.code || field != c.field {
			t.Errorf("%s: %d %s, want 400 %s field %q", c.name, res.status, res.body, c.code, c.field)
		}
	}
	if got := benView(t, e.do(t, http.MethodGet, one, nil)).Label; got != "Aunt" {
		t.Errorf("a refused PATCH changed the label to %q", got)
	}
}

func TestVerificationAnswerErrors(t *testing.T) {
	e := newBenEnv(false)
	id := e.add(t, "Aunt", benMasked(1), nil).ID
	url := pathBeneficiaries + "/" + id + "/verification"
	cases := []struct {
		name  string
		body  string
		code  string
		field string
	}{
		{"no answers", `{}`, "invalid_field", "answers"},
		{"answers is null", `{"answers": null}`, "invalid_field", "answers"},
		{"answers is a list", `{"answers": []}`, "invalid_field", "answers"},
		{"answers is text", `{"answers": "NO"}`, "invalid_field", "answers"},
		{"missing coercion", `{"answers": {"acquaintance": "YES", "secrecy": "NO"}}`, "invalid_field", "coercion"},
		{"lower-case answer", `{"answers": {"coercion": "no", "acquaintance": "YES", "secrecy": "NO"}}`, "invalid_field", "coercion"},
		{"a bool", `{"answers": {"coercion": "NO", "acquaintance": true, "secrecy": "NO"}}`, "invalid_field", "acquaintance"},
		{"a null", `{"answers": {"coercion": "NO", "acquaintance": "YES", "secrecy": null}}`, "invalid_field", "secrecy"},
		{"padded", `{"answers": {"coercion": "NO", "acquaintance": "YES", "secrecy": " NO"}}`, "invalid_field", "secrecy"},
		{"first offender wins", `{"answers": {"coercion": "x", "acquaintance": "y", "secrecy": "z"}}`, "invalid_field", "coercion"},
		{"body is a list", `[]`, "invalid_request", ""},
	}
	for _, c := range cases {
		res := e.raw(http.MethodPost, url, c.body)
		code, msg, field := errorFields(t, res)
		if res.status != http.StatusBadRequest || code != c.code || field != c.field {
			t.Errorf("%s: %d %s, want 400 %s field %q", c.name, res.status, res.body, c.code, c.field)
		}
		if c.code == "invalid_field" && msg != "Please answer each question with Yes or No." {
			t.Errorf("%s: message %q", c.name, msg)
		}
	}
	// Other keys are ignored, and nothing was recorded by the refusals.
	ok := e.raw(http.MethodPost, url, `{"answers": {"coercion": "NO", "acquaintance": "YES", "secrecy": "NO", "extra": "x"}, "otp": "482913"}`)
	if ok.status != http.StatusOK {
		t.Fatalf("answers with extra keys = %d %s, want 200", ok.status, ok.body)
	}
	got := benView(t, e.do(t, http.MethodGet, pathBeneficiaries+"/"+id, nil))
	if len(got.History) != 2 {
		t.Errorf("history = %+v, want the add and one check", got.History)
	}
}

func TestNotFoundBodiesHoldNoSubmittedValue(t *testing.T) {
	e := newBenEnv(false)
	e.add(t, "Aunt", benMasked(1), nil)
	unknown := strings.Repeat("c", 32)
	for _, id := range []string{unknown, "short", strings.Repeat("A", 32), "a..b-zq", strings.Repeat("c", 33)} {
		for _, call := range []struct {
			method, path string
			body         any
		}{
			{http.MethodGet, "/" + id, nil},
			{http.MethodPatch, "/" + id, map[string]any{"label": "Raj"}},
			{http.MethodDelete, "/" + id, nil},
			{http.MethodPost, "/" + id + "/verification", passingAnswers()},
		} {
			res := e.do(t, call.method, pathBeneficiaries+call.path, call.body)
			code, msg, _ := errorFields(t, res)
			if res.status != http.StatusNotFound || code != "not_found" || msg != "We could not find that recipient." {
				t.Errorf("%s %s = %d %s, want 404 not_found", call.method, call.path, res.status, res.body)
			}
			if strings.Contains(string(res.body), id) {
				t.Errorf("the body of %s %s holds the submitted id", call.method, call.path)
			}
		}
	}
}

func TestExpiredRecipientIsNotFound(t *testing.T) {
	e := newBenEnv(false)
	id := e.add(t, "Aunt", benMasked(1), nil).ID
	e.clock.AdvanceSeconds(store.BeneficiaryTTLSeconds + 1)
	if res := e.do(t, http.MethodGet, pathBeneficiaries+"/"+id, nil); res.status != http.StatusNotFound {
		t.Fatalf("GET of an expired recipient = %d, want 404", res.status)
	}
}

func TestStateConflictCarriesTheCurrentRecipient(t *testing.T) {
	e := newBenEnv(false)
	id := e.add(t, "Aunt", benMasked(1), nil).ID
	one := pathBeneficiaries + "/" + id

	change := func() {
		rec, err := e.mem.GetBeneficiary(context.Background(), store.PayerKey, id)
		if err != nil {
			t.Fatalf("competing read: %v", err)
		}
		rec.Label = "Changed elsewhere"
		if err := e.mem.ReplaceBeneficiary(context.Background(), store.PayerKey, id, rec.Version, rec); err != nil {
			t.Fatalf("competing write: %v", err)
		}
	}

	for _, call := range []struct {
		name   string
		method string
		path   string
		body   any
		hook   func(func())
	}{
		{"PATCH", http.MethodPatch, one, map[string]any{"label": "Mine"}, func(f func()) { e.hook.beforeReplace = f }},
		{"verification", http.MethodPost, one + "/verification", passingAnswers(), func(f func()) { e.hook.beforeReplace = f }},
		{"DELETE", http.MethodDelete, one, nil, func(f func()) { e.hook.beforeDelete = f }},
	} {
		call.hook(change)
		res := e.do(t, call.method, call.path, call.body)
		var body struct {
			Error struct {
				Code    string `json:"code"`
				Message string `json:"message"`
			} `json:"error"`
			Beneficiary *beneficiary.View `json:"beneficiary"`
		}
		res.json(t, &body)
		if res.status != http.StatusConflict || body.Error.Code != "state_conflict" ||
			body.Error.Message != "This recipient was just changed. Here is how it looks now." {
			t.Errorf("%s: %d %s, want 409 state_conflict", call.name, res.status, res.body)
			continue
		}
		if body.Beneficiary == nil || body.Beneficiary.ID != id || body.Beneficiary.History != nil {
			t.Errorf("%s: conflict view = %+v, want the current recipient without history", call.name, body.Beneficiary)
		}
		// The next request changes the label back, so the loop starts from "Changed elsewhere" again.
	}
	if got := benView(t, e.do(t, http.MethodGet, one, nil)).Label; got != "Changed elsewhere" {
		t.Errorf("label = %q: the lost requests must change nothing", got)
	}
}

func TestLostRaceAgainstADeleteIsNotFound(t *testing.T) {
	e := newBenEnv(false)
	id := e.add(t, "Aunt", benMasked(1), nil).ID
	e.hook.beforeReplace = func() {
		rec, _ := e.mem.GetBeneficiary(context.Background(), store.PayerKey, id)
		if err := e.mem.DeleteBeneficiary(context.Background(), store.PayerKey, id, rec.Version); err != nil {
			t.Fatalf("competing delete: %v", err)
		}
	}
	res := e.do(t, http.MethodPatch, pathBeneficiaries+"/"+id, map[string]any{"label": "Mine"})
	if code, _, _ := errorFields(t, res); res.status != http.StatusNotFound || code != "not_found" {
		t.Fatalf("PATCH after a delete = %d %s, want 404 not_found", res.status, res.body)
	}
}

func TestRecipientStoreFailuresBecomeAFixedInternalError(t *testing.T) {
	e := newBenEnv(false)
	id := e.add(t, "Aunt", benMasked(1), nil).ID
	boom := &storeDown{text: "table RukPayVaults is down at 10.0.0.7"}
	e.hook.getErr, e.hook.listErr = boom, boom
	for _, call := range []struct {
		method, path string
		body         any
	}{
		{http.MethodGet, pathBeneficiaries, nil},
		{http.MethodPost, pathBeneficiaries, map[string]any{"label": "Raj", "identifier_masked": benMasked(2)}},
		{http.MethodGet, pathBeneficiaries + "/" + id, nil},
		{http.MethodPatch, pathBeneficiaries + "/" + id, map[string]any{"label": "Raj"}},
		{http.MethodDelete, pathBeneficiaries + "/" + id, nil},
		{http.MethodPost, pathBeneficiaries + "/" + id + "/verification", passingAnswers()},
	} {
		res := e.do(t, call.method, call.path, call.body)
		code, msg, _ := errorFields(t, res)
		if res.status != http.StatusInternalServerError || code != "internal" || msg != msgInternal {
			t.Errorf("%s %s = %d %s, want 500 internal", call.method, call.path, res.status, res.body)
		}
		if strings.Contains(string(res.body), "RukPayVaults") || strings.Contains(string(res.body), "10.0.0.7") {
			t.Errorf("the body of %s %s leaks the store error: %s", call.method, call.path, res.body)
		}
	}
}

// storeDown is an error with text that must never reach a response.
type storeDown struct{ text string }

func (e *storeDown) Error() string { return e.text }

func TestRoutesAnswer500WithoutABeneficiaryStore(t *testing.T) {
	clock := newTestClock()
	mem := store.NewMemoryStoreWithClock(clock.Now)
	e := &testEnv{}
	handler, _ := assemble(Config{StorageDriver: "memory", AllowedOrigin: harnessOrigin, HMACKey: []byte(harnessKey)}, Deps{Store: &countingStore{VaultStore: mem}, Clock: clock.Now})
	e.handler = handler
	for _, call := range []struct{ method, path string }{
		{http.MethodGet, pathBeneficiaries},
		{http.MethodPost, pathBeneficiaries},
		{http.MethodGet, pathBeneficiaries + "/" + strings.Repeat("a", 32)},
	} {
		res := e.do(t, call.method, call.path, nil)
		if code, _, _ := errorFields(t, res); res.status != http.StatusInternalServerError || code != "internal" {
			t.Errorf("%s %s = %d %s, want 500 internal", call.method, call.path, res.status, res.body)
		}
	}
}

func TestMethodsOfTheRecipientRoutes(t *testing.T) {
	e := newBenEnv(false)
	id := strings.Repeat("a", 32)
	for _, c := range []struct {
		method, path string
		want         int
	}{
		{http.MethodPut, pathBeneficiaries, http.StatusMethodNotAllowed},
		{http.MethodDelete, pathBeneficiaries, http.StatusMethodNotAllowed},
		{http.MethodPut, pathBeneficiaries + "/" + id, http.StatusMethodNotAllowed},
		{http.MethodGet, pathBeneficiaries + "/" + id + "/verification", http.StatusMethodNotAllowed},
		{http.MethodPost, pathBeneficiaries + "/" + id + "/other", http.StatusNotFound},
	} {
		if res := e.do(t, c.method, c.path, nil); res.status != c.want {
			t.Errorf("%s %s = %d, want %d", c.method, c.path, res.status, c.want)
		}
	}
}
