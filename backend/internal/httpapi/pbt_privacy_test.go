package httpapi

import (
	"fmt"
	"net/http"
	"strings"
	"testing"

	"pgregory.net/rapid"

	"github.com/RahulKumar1119/rukpay/backend/internal/store"
)

// The sentinels: values that must never be kept, logged or sent back. The ones in
// unknownSentinels travel in fields the API does not declare. The raw ones travel in
// fields that do exist but hold a value that is not allowed.
var (
	unknownSentinels = map[string]string{
		"otp":            "OTP-Zq91xk",
		"pin":            "PIN-Zq82yk",
		"password":       "PW-hunter2-Zq73zk",
		"passcode":       "PC-Zq64wk",
		"cvv":            "CVV-Zq55vk",
		"account_number": "ACCT-5521998877665544",
		"upi_id":         "zq.sentinel@okaxis",
		"phone":          "PH-9876501234",
	}
	rawAccount = "5521998877665544"
	rawUPI     = "zq.sentinel@okaxis"
	rawPhone   = "9876501234"
)

// sentinelFields returns the unknown fields as JSON members, such as `"otp":"..."`.
func sentinelFields() string {
	var parts []string
	for key, value := range unknownSentinels {
		parts = append(parts, `"`+key+`":"`+value+`"`)
	}
	return strings.Join(parts, ",")
}

// allSentinels lists every value that must not be found anywhere.
func allSentinels() []string {
	list := []string{rawAccount, rawUPI, rawPhone}
	for _, v := range unknownSentinels {
		list = append(list, v)
	}
	return list
}

// everythingKept returns the text of all that the service stored: every recipient
// with its history, every history event and every vault the responses named.
func everythingKept(tb rapid.TB, e *benEnv, vaultIDs []string) string {
	tb.Helper()
	var b strings.Builder
	recs, err := e.mem.ListBeneficiaries(contextBackground(), store.PayerKey)
	if err != nil {
		tb.Fatalf("list recipients: %v", err)
	}
	fmt.Fprintf(&b, "%+v\n", recs)
	events, err := e.mem.RecentHistory(contextBackground(), store.PayerKey, 1<<20)
	if err != nil {
		tb.Fatalf("read the history: %v", err)
	}
	fmt.Fprintf(&b, "%+v\n", events)
	for _, id := range vaultIDs {
		fmt.Fprintf(&b, "%+v\n", e.record(tb, id))
	}
	return b.String()
}

// Feature: risk-intelligence, Property 29: Nothing submitted is kept, logged or echoed
//
// A request that carries an OTP, a PIN, a password, a CVV, a raw account number, a
// raw UPI id or a raw phone number, in a field the API declares or in one it does
// not, to the evaluate route or to any recipient route, leaves none of those values
// in a response, in the log, in a stored recipient, in a history event or in a
// stored vault.
//
// **Validates: Requirements 14.9, 15.13, 24.1, 24.2, 24.3, 24.9, 24.10**
func TestNothingSubmittedIsKeptLoggedOrEchoed(t *testing.T) {
	rapid.Check(t, func(rt *rapid.T) {
		e := newBenEnv(false)
		known := e.add(rt, "Aunt", benMasked(1), nil)
		e.passCheck(rt, known.ID)
		one := pathBeneficiaries + "/" + known.ID
		extra := sentinelFields()
		raw := rapid.SampledFrom([]string{rawAccount, rawUPI, rawPhone}).Draw(rt, "raw")

		type call struct{ method, path, body string }
		calls := []call{
			// Unknown fields beside valid values.
			{http.MethodPost, pathEvaluate, `{"amount_inr":450,"beneficiary_age_hours":720,"beneficiary_id":"` + known.ID + `",` + extra + `}`},
			{http.MethodPost, pathEvaluate, `{"amount_inr":450,"beneficiary_age_hours":720,"upi_masked":"s***@okaxis",` + extra + `}`},
			{http.MethodPost, pathBeneficiaries, `{"label":"Raj","identifier_masked":"` + benMasked(2) + `",` + extra + `}`},
			{http.MethodPatch, one, `{"label":"Auntie",` + extra + `}`},
			{http.MethodPost, one + "/verification", `{"answers":{"coercion":"NO","acquaintance":"YES","secrecy":"NO"},` + extra + `}`},
			{http.MethodGet, one, ``},
			{http.MethodGet, pathBeneficiaries, ``},
			// Raw values in fields that exist but must be masked.
			{http.MethodPost, pathEvaluate, `{"amount_inr":450,"beneficiary_age_hours":720,"beneficiary_masked":"` + raw + `",` + extra + `}`},
			{http.MethodPost, pathEvaluate, `{"amount_inr":450,"beneficiary_age_hours":720,"upi_masked":"` + raw + `"}`},
			{http.MethodPost, pathEvaluate, `{"amount_inr":450,"beneficiary_age_hours":720,"phone_masked":"` + raw + `"}`},
			{http.MethodPost, pathEvaluate, `{"amount_inr":450,"beneficiary_age_hours":720,"payer_account_masked":"` + raw + `"}`},
			{http.MethodPost, pathBeneficiaries, `{"label":"Raj","identifier_masked":"` + raw + `",` + extra + `}`},
			{http.MethodPost, pathBeneficiaries, `{"label":"` + raw + `","identifier_masked":"` + benMasked(3) + `"}`},
			{http.MethodPatch, one, `{"label":"` + raw + `"}`},
			// Raw values in the path.
			{http.MethodGet, pathBeneficiaries + "/" + raw, ``},
			{http.MethodDelete, pathBeneficiaries + "/" + raw, ``},
			{http.MethodPost, pathEvaluate, `{"amount_inr":450,"beneficiary_age_hours":720,"beneficiary_id":"` + raw + `"}`},
		}

		var vaultIDs []string
		order := rapid.Permutation(calls).Draw(rt, "order")
		for _, c := range order {
			res := e.raw(c.method, c.path, c.body)
			for _, s := range allSentinels() {
				if strings.Contains(string(res.body), s) {
					rt.Fatalf("%s %s with %.120q echoed %q: %s", c.method, c.path, c.body, s, res.body)
				}
			}
			if c.path == pathEvaluate && res.status == http.StatusOK {
				vaultIDs = append(vaultIDs, res.view(rt).ID)
			}
		}

		logs := e.logs.String()
		kept := everythingKept(rt, e, vaultIDs)
		for _, s := range allSentinels() {
			if strings.Contains(logs, s) {
				rt.Fatalf("the log holds %q:\n%s", s, logs)
			}
			if strings.Contains(kept, s) {
				rt.Fatalf("the stored data holds %q:\n%s", s, kept)
			}
		}
	})
}
