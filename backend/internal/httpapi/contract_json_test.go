package httpapi

import (
	"context"
	"encoding/json"
	"net/http"
	"reflect"
	"sort"
	"strings"
	"testing"

	"github.com/RahulKumar1119/rukpay/backend/internal/beneficiary"
	"github.com/RahulKumar1119/rukpay/backend/internal/risk"
	"github.com/RahulKumar1119/rukpay/backend/internal/store"
	"github.com/RahulKumar1119/rukpay/backend/internal/vault"
)

// JSON contract tests (Requirement 27.11), in the style of vault/types_test.go.
// This file starts with the Contribution and the `explanation` key of a View.
// Later groups of the risk-intelligence plan add the beneficiary types here.

// viewKeysBeforeTheExplanation is the set of keys that every View carried before
// the Explanation existed and carries now, whatever its state. guardian_token and
// evidence_summary are left out because they appear only in LOCKED_15M and
// VETOED.
var viewKeysBeforeTheExplanation = []string{
	"metadata", "reason", "reconfirm_required", "remaining_seconds", "risk_score", "settled", "state", "vault_id",
}

// contractJSONFields lists, sorted, the JSON key of every exported field of t. It
// reads the declared fields, so a field added without a change to this test fails
// it.
func contractJSONFields(t reflect.Type) []string {
	var names []string
	for i := 0; i < t.NumField(); i++ {
		f := t.Field(i)
		if !f.IsExported() {
			continue
		}
		name := strings.Split(f.Tag.Get("json"), ",")[0]
		if name == "-" {
			continue
		}
		if name == "" {
			name = f.Name
		}
		names = append(names, name)
	}
	sort.Strings(names)
	return names
}

// contractKeys returns the sorted top-level keys of the JSON object raw.
func contractKeys(tb testing.TB, raw []byte) []string {
	tb.Helper()
	var members map[string]json.RawMessage
	if err := json.Unmarshal(raw, &members); err != nil {
		tb.Fatalf("%s is not a JSON object: %v", raw, err)
	}
	keys := make([]string, 0, len(members))
	for k := range members {
		keys = append(keys, k)
	}
	sort.Strings(keys)
	return keys
}

// withKeys returns the sorted union of base and extra, as a new slice.
func withKeys(base []string, extra ...string) []string {
	all := append(append([]string{}, base...), extra...)
	sort.Strings(all)
	return all
}

// A Contribution is an object with the keys signal, points and reason
// (Requirement 2.9), and since issue #12 a fourth, code, which names the sentence
// for a client that shows another language. The first three are always written,
// even for a zero value. The code is left out when it is empty, which is how a
// Contribution stored before codes existed reads.
func TestContributionJSONKeysAreSignalPointsReasonAndCode(t *testing.T) {
	want := []string{"code", "points", "reason", "signal"}
	if got := contractJSONFields(reflect.TypeOf(store.Contribution{})); !reflect.DeepEqual(got, want) {
		t.Fatalf("declared JSON fields = %v, want %v", got, want)
	}
	if reflect.TypeOf(risk.Contribution{}) != reflect.TypeOf(store.Contribution{}) {
		t.Fatalf("risk.Contribution and store.Contribution are two types, want one shape")
	}

	samples := []store.Contribution{
		{Signal: "amount", Points: 35, Reason: "This is a very large payment.", Code: "amount_top"},
		{Signal: "score_cap", Points: -10, Reason: "The total cannot go above its upper limit.", Code: "score_cap"},
		// One stored before codes existed has none, and the key is left out.
		{Signal: "amount", Points: 35, Reason: "This is a very large payment."},
		{},
	}
	for _, c := range samples {
		raw, err := json.Marshal(c)
		if err != nil {
			t.Fatalf("Marshal(%+v) = %v, want nil", c, err)
		}
		wantKeys := want
		if c.Code == "" {
			wantKeys = []string{"points", "reason", "signal"}
		}
		if got := contractKeys(t, raw); !reflect.DeepEqual(got, wantKeys) {
			t.Errorf("keys of %s = %v, want %v", raw, got, wantKeys)
		}

		// signal and reason are strings. points is a JSON number with no fraction.
		var typed map[string]json.RawMessage
		if err := json.Unmarshal(raw, &typed); err != nil {
			t.Fatalf("Unmarshal(%s) = %v, want nil", raw, err)
		}
		var text string
		if json.Unmarshal(typed["signal"], &text) != nil || json.Unmarshal(typed["reason"], &text) != nil {
			t.Errorf("signal or reason in %s is not a JSON string", raw)
		}
		if p := string(typed["points"]); strings.ContainsAny(p, ".eE\"") {
			t.Errorf("points in %s is %s, want a number with no fraction and no quotes", raw, p)
		}

		var back store.Contribution
		if err := json.Unmarshal(raw, &back); err != nil || back != c {
			t.Errorf("round trip of %s = %+v (%v), want %+v", raw, back, err, c)
		}
	}
}

// A View declares the eight keys it had before the Explanation, the two that
// appear only in some states, `explanation`, and the two codes of the reason
// (issue #12). Nothing else.
func TestViewDeclaresTheExplanationKeyAndNothingElseNew(t *testing.T) {
	want := withKeys(viewKeysBeforeTheExplanation, "evidence_summary", "guardian_token", "explanation", "reason_code", "reason_parts")
	if got := contractJSONFields(reflect.TypeOf(vault.View{})); !reflect.DeepEqual(got, want) {
		t.Fatalf("declared JSON fields of View = %v, want %v", got, want)
	}
}

// The `explanation` key is optional on a View. A nil pointer leaves it out, which
// is how a record from before the feature reads (Requirement 2.5). A pointer to
// an empty slice writes []. A pointer to a list writes the Contributions in
// order. Each case survives a round trip with its own meaning.
func TestViewExplanationKeyIsOptional(t *testing.T) {
	list := []risk.Contribution{
		{Signal: "amount", Points: 35, Reason: "This is a very large payment."},
		{Signal: "late_night", Points: 10, Reason: "The payment is being made late at night."},
	}
	empty := []risk.Contribution{}

	tests := []struct {
		name     string
		view     vault.View
		wantKeys []string
		wantText string // the exact explanation member, or "" when the key must be absent
	}{
		{"nil pointer: key left out", vault.View{ID: "v1", State: store.StateInstantPass}, viewKeysBeforeTheExplanation, ""},
		{"pointer to empty slice: []", vault.View{ID: "v1", State: store.StateInstantPass, Explanation: &empty},
			withKeys(viewKeysBeforeTheExplanation, "explanation"), "[]"},
		{"pointer to a list: the list", vault.View{ID: "v1", State: store.StateLocked15M, Explanation: &list},
			withKeys(viewKeysBeforeTheExplanation, "explanation"),
			`[{"signal":"amount","points":35,"reason":"This is a very large payment."},` +
				`{"signal":"late_night","points":10,"reason":"The payment is being made late at night."}]`},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			raw, err := json.Marshal(tt.view)
			if err != nil {
				t.Fatalf("Marshal = %v, want nil", err)
			}
			if got := contractKeys(t, raw); !reflect.DeepEqual(got, tt.wantKeys) {
				t.Fatalf("keys of %s = %v, want %v", raw, got, tt.wantKeys)
			}
			var members map[string]json.RawMessage
			_ = json.Unmarshal(raw, &members)
			text, present := members["explanation"]
			if tt.wantText == "" && (present || strings.Contains(string(raw), "null")) {
				t.Errorf("View %s holds an explanation key or a null, want the key left out", raw)
			}
			if tt.wantText != "" && string(text) != tt.wantText {
				t.Errorf("explanation = %s, want %s", text, tt.wantText)
			}

			var back vault.View
			if err := json.Unmarshal(raw, &back); err != nil {
				t.Fatalf("Unmarshal = %v, want nil", err)
			}
			if !reflect.DeepEqual(back, tt.view) {
				t.Errorf("round trip = %+v, want %+v (absent, empty and filled must stay apart)", back, tt.view)
			}
		})
	}
}

// Through the router: a vault written before the feature reads with no
// `explanation` key and the key set it always had, a vault with an empty
// Explanation reads with [], and a new vault reads with the key (Requirements 2.1,
// 2.2, 2.5, 2.6, 23.7).
func TestRouterWritesTheExplanationKeyOnlyWhereThereIsOne(t *testing.T) {
	e := newTestEnv(false)
	ctx := context.Background()

	created := e.do(t, http.MethodPost, pathEvaluate, presetLocked())
	if created.status != http.StatusOK {
		t.Fatalf("evaluate = %d %s, want 200", created.status, created.body)
	}
	lockedKeys := withKeys(viewKeysBeforeTheExplanation, "guardian_token")
	if got, want := contractKeys(t, created.body), withKeys(lockedKeys, "explanation", "reason_code", "reason_parts"); !reflect.DeepEqual(got, want) {
		t.Fatalf("evaluate keys = %v, want %v", got, want)
	}
	id := created.view(t).ID

	// legacy writes the record as one from before the feature was: it has no codes for its reason.
	rewrite := func(explanation []store.Contribution, legacy bool) reply {
		t.Helper()
		rec := e.record(t, id)
		next := rec
		next.Explanation = explanation
		if legacy {
			next.ReasonCode, next.ReasonParts = "", nil
		}
		if err := e.mem.UpdateIf(ctx, id, rec.State, next); err != nil {
			t.Fatalf("rewrite the record: %v", err)
		}
		res := e.do(t, http.MethodGet, pathVaultBase+id, nil)
		if res.status != http.StatusOK {
			t.Fatalf("GET = %d %s, want 200", res.status, res.body)
		}
		return res
	}

	old := rewrite(nil, true)
	if got := contractKeys(t, old.body); !reflect.DeepEqual(got, lockedKeys) {
		t.Errorf("an old record reads with the keys %v, want exactly %v", got, lockedKeys)
	}
	if strings.Contains(string(old.body), "explanation") || strings.Contains(string(old.body), "null") {
		t.Errorf("an old record reads as %s, want no explanation key and no null", old.body)
	}

	// This record is the one the legacy step above wrote back, so it still has no codes.
	present := rewrite([]store.Contribution{}, false)
	if got, want := contractKeys(t, present.body), withKeys(lockedKeys, "explanation"); !reflect.DeepEqual(got, want) {
		t.Errorf("a record with an empty Explanation reads with the keys %v, want %v", got, want)
	}
	if !strings.Contains(string(present.body), `"explanation":[]`) {
		t.Errorf("an empty Explanation reads as %s, want \"explanation\":[]", present.body)
	}
}

// The saved recipient bodies (Requirement 22.4 and 27.11). Design conflict C-5: the
// PATCH holds five keys, the three it changes and the two switches that say whether
// the request is made under pressure.

var unknownKeys = []string{"otp", "pin", "password", "passcode", "cvv", "account_number", "upi_id", "phone"}

// A Beneficiary_View declares the ten keys it always writes, verified_at only once
// a check has passed, and history only on the single-recipient read. It has no key
// for the payment count, the first payment, the version or the expiry.
func TestBeneficiaryViewKeys(t *testing.T) {
	always := []string{
		"added_at", "age_hours", "beneficiary_id", "identifier_masked", "indicators", "label",
		"pressure_flag", "protection_level", "trust_eligible_at", "trust_level",
	}
	want := withKeys(always, "history", "verified_at")
	if got := contractJSONFields(reflect.TypeOf(beneficiary.View{})); !reflect.DeepEqual(got, want) {
		t.Fatalf("declared JSON fields of the view = %v, want %v", got, want)
	}

	e := newBenEnv(false)
	created := e.do(t, http.MethodPost, pathBeneficiaries, map[string]any{"label": "Aunt", "identifier_masked": "XXXX-XXXX-4821"})
	if got := contractKeys(t, created.body); !reflect.DeepEqual(got, always) {
		t.Errorf("a new recipient has the keys %v, want %v", got, always)
	}
	id := benView(t, created).ID
	e.passCheck(t, id)
	one := e.do(t, http.MethodGet, pathBeneficiaries+"/"+id, nil)
	if got, want := contractKeys(t, one.body), withKeys(always, "history", "verified_at"); !reflect.DeepEqual(got, want) {
		t.Errorf("a checked recipient read alone has the keys %v, want %v", got, want)
	}
	list := e.do(t, http.MethodGet, pathBeneficiaries, nil)
	var rows []map[string]json.RawMessage
	if err := json.Unmarshal(list.body, &rows); err != nil || len(rows) != 1 {
		t.Fatalf("list = %s, %v", list.body, err)
	}
	if _, has := rows[0]["history"]; has {
		t.Errorf("the list carries history")
	}
	if _, has := rows[0]["verified_at"]; !has {
		t.Errorf("a checked recipient in the list has no verified_at")
	}
	for _, banned := range []string{"payment_count", "first_payment", "version", "expires_at"} {
		if strings.Contains(string(one.body), banned) {
			t.Errorf("the view holds %q", banned)
		}
	}

	// A view survives a round trip.
	var view beneficiary.View
	if err := json.Unmarshal(one.body, &view); err != nil {
		t.Fatalf("decode: %v", err)
	}
	again, err := json.Marshal(view)
	if err != nil || string(again) != string(one.body) {
		t.Errorf("round trip = %s (%v), want %s", again, err, one.body)
	}
}

// The request bodies declare exactly their keys.
func TestBeneficiaryRequestBodiesDeclareOnlyTheirKeys(t *testing.T) {
	for _, tt := range []struct {
		name string
		typ  reflect.Type
		want []string
	}{
		{"add", reflect.TypeOf(addBody{}), []string{"active_unknown_call", "identifier_masked", "is_late_night", "label"}},
		{"patch", reflect.TypeOf(patchBody{}), []string{"active_unknown_call", "is_late_night", "label", "protection_level", "trust_level"}},
		{"verification", reflect.TypeOf(verificationBody{}), []string{"answers"}},
		{"verification answer", reflect.TypeOf(verificationResponse{}), []string{"beneficiary", "message", "outcome"}},
		{"removed", reflect.TypeOf(removedBody{}), []string{"removed"}},
	} {
		if got := contractJSONFields(tt.typ); !reflect.DeepEqual(got, tt.want) {
			t.Errorf("%s: declared JSON fields = %v, want %v", tt.name, got, tt.want)
		}
	}
}

// The evaluate body gains one key, beneficiary_id, and nothing else (Requirement
// 22.4). The embedded signals appear at the top level, as before.
func TestEvaluateBodyGainsOnlyBeneficiaryID(t *testing.T) {
	id := strings.Repeat("a", 32)
	full := vault.EvaluateRequest{
		Signals:            risk.Signals{AmountINR: 1, BeneficiaryAgeHrs: 1, IsLateNight: true, ActiveUnknownCall: true, RapidRetryCount: 1},
		PayerAccountMasked: "XXXX-XXXX-4821", BeneficiaryMasked: "XXXX-XXXX-4822", UPIMasked: "r***@okaxis", PhoneMasked: "+91-XXXXXX3210",
		BeneficiaryID: &id, BeneficiaryAgeOmitted: true,
	}
	raw, err := json.Marshal(full)
	if err != nil {
		t.Fatalf("marshal: %v", err)
	}
	want := []string{
		"active_unknown_call", "amount_inr", "beneficiary_age_hours", "beneficiary_id", "beneficiary_masked", "is_late_night",
		"payer_account_masked", "phone_masked", "rapid_retry_count", "upi_masked",
	}
	if got := contractKeys(t, raw); !reflect.DeepEqual(got, want) {
		t.Errorf("evaluate keys = %v, want %v", got, want)
	}
	if strings.Contains(string(raw), "Omitted") || strings.Contains(string(raw), "omitted") {
		t.Errorf("the router's own flag is in the JSON: %s", raw)
	}
	// Without an id the key is not written at all.
	raw, _ = json.Marshal(vault.EvaluateRequest{Signals: risk.Signals{AmountINR: 1}})
	if strings.Contains(string(raw), "beneficiary_id") {
		t.Errorf("a request with no id writes the key: %s", raw)
	}
}

// A field that the API does not declare, such as an OTP, a PIN, a password or a raw
// identifier, decodes without an error, is dropped, and never appears when the
// request is encoded again.
func TestUnknownFieldsAreDroppedFromEveryRecipientBody(t *testing.T) {
	extra := ""
	for _, key := range unknownKeys {
		extra += `,"` + key + `":"SENTINEL-` + key + `"`
	}
	for _, tt := range []struct {
		name string
		body string
		dst  any
	}{
		{"add", `{"label":"Raj","identifier_masked":"XXXX-XXXX-4821","is_late_night":true` + extra + `}`, &addBody{}},
		{"patch", `{"label":"Raj","trust_level":"NEW","is_late_night":false` + extra + `}`, &patchBody{}},
		{"verification", `{"answers":{"coercion":"NO","acquaintance":"YES","secrecy":"NO"}` + extra + `}`, &verificationBody{}},
		{"evaluate", `{"amount_inr":450,"beneficiary_age_hours":720` + extra + `}`, &vault.EvaluateRequest{}},
	} {
		if err := decodeBytes([]byte(tt.body), tt.dst); err != nil {
			t.Errorf("%s: decode = %v, want nil: an unknown field must be ignored", tt.name, err)
			continue
		}
		again, err := json.Marshal(tt.dst)
		if err != nil {
			t.Fatalf("%s: marshal: %v", tt.name, err)
		}
		for _, key := range unknownKeys {
			if strings.Contains(string(again), key) || strings.Contains(string(again), "SENTINEL") {
				t.Errorf("%s: the request encodes as %s, which holds %q", tt.name, again, key)
			}
		}
	}
}

// Each request body survives a round trip: what is decoded is what is encoded.
func TestRecipientBodiesRoundTrip(t *testing.T) {
	add := addBody{Label: "Raj", IdentifierMasked: "r***@okaxis", IsLateNight: true, ActiveUnknownCall: false}
	raw, _ := json.Marshal(add)
	var addBack addBody
	if err := decodeBytes(raw, &addBack); err != nil || addBack != add {
		t.Errorf("add round trip = %+v (%v), want %+v", addBack, err, add)
	}
	label, trust := "Raj", "TRUSTED"
	patch := patchBody{Label: &label, TrustLevel: &trust, IsLateNight: json.RawMessage("true"), ActiveUnknownCall: json.RawMessage("false")}
	raw, _ = json.Marshal(patch)
	var patchBack patchBody
	if err := decodeBytes(raw, &patchBack); err != nil || *patchBack.Label != label || *patchBack.TrustLevel != trust ||
		string(patchBack.IsLateNight) != "true" || string(patchBack.ActiveUnknownCall) != "false" || patchBack.ProtectionLevel != nil {
		t.Errorf("patch round trip = %+v (%v)", patchBack, err)
	}
}
