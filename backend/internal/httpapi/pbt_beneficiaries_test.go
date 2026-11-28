package httpapi

import (
	"net/http"
	"strings"
	"testing"

	"pgregory.net/rapid"
)

// knownMessages is every message an error answer of the recipient routes may carry,
// by code, written out here and not read from the code under test.
var knownMessages = map[string][]string{
	"invalid_field": {
		"Please use a short nickname of up to 40 characters, with no long number and no @ sign.",
		"Please send the recipient in the protected format only.",
		"Please choose a valid trust setting.",
		"Please choose a valid care setting.",
		"Please answer yes or no for the two switches.",
		"Please answer each question with Yes or No.",
		"That saved recipient could not be found. Please choose another one.",
	},
	"invalid_request":       {"We could not read that request. Please check it and try again."},
	"not_found":             {"We could not find that recipient."},
	"duplicate_beneficiary": {"That recipient is already on your list."},
	"beneficiary_limit":     {"Your list is full. Please remove a recipient before adding another."},
	"not_ready":             {wantNotVerified, wantWaiting, wantPressure, wantStandard},
	"state_conflict":        {"This recipient was just changed. Here is how it looks now."},
	"too_large":             {"That request is too large. Please try again with less information."},
	"internal":              {"Something went wrong on our side. Please try again in a moment."},
}

// allowedField is the set of fields an error may name, by code.
var allowedFields = map[string][]string{
	"invalid_field": {
		"label", "identifier_masked", "trust_level", "protection_level", "is_late_night", "active_unknown_call",
		"answers", "coercion", "acquaintance", "secrecy", "beneficiary_id",
	},
	"not_ready": {"trust_level", "protection_level"},
}

func inList(list []string, v string) bool {
	for _, item := range list {
		if item == v {
			return true
		}
	}
	return false
}

// A sentinel the caller sends in a place where it may be wrong. It must never come
// back in a response.
const sentinelText = "ZqSentinelValue"

// checkFixedAnswer fails unless an error answer is one of the fixed ones: a known
// code, one of that code's messages, a field the code may name, no submitted text.
func checkFixedAnswer(tb rapid.TB, res reply, submitted ...string) {
	tb.Helper()
	if res.status < 400 {
		return
	}
	code, msg, field := errorFields(tb, res)
	messages, ok := knownMessages[code]
	if !ok {
		tb.Fatalf("status %d has the unknown code %q: %s", res.status, code, res.body)
	}
	if !inList(messages, msg) {
		tb.Fatalf("code %q has the message %q, which is not one of its fixed texts", code, msg)
	}
	if field != "" && !inList(allowedFields[code], field) {
		tb.Fatalf("code %q names the field %q", code, field)
	}
	for _, text := range submitted {
		if text != "" && strings.Contains(string(res.body), text) {
			tb.Fatalf("the answer holds the submitted text %q: %s", text, res.body)
		}
	}
}

// Feature: risk-intelligence, Property 28: Error answers are fixed, safe and in the stated order
//
// For any request to a recipient route, an error answer carries a known code, one of
// the fixed messages of that code and a field it may name, and holds nothing the
// caller submitted. When a request fails several checks, the answer is for the first
// of them in the order: size, shape, field values, id not stored, then the refusals
// and conflicts.
//
// **Validates: Requirements 15.7, 15.9, 15.11, 15.15, 15.16, 16.15, 24.4**
func TestRecipientErrorAnswersAreFixedAndInOrder(t *testing.T) {
	rapid.Check(t, func(rt *rapid.T) {
		e := newBenEnv(false)
		known := e.add(rt, "Aunt", benMasked(1), nil)
		unknownID := strings.Repeat("d", 32)
		wrongShape := rapid.SampledFrom([]string{"notanid-zq", "short-zq", strings.Repeat("D", 32), strings.Repeat("d", 31), strings.Repeat("d", 33), "abc.def-zq"}).Draw(rt, "wrong_shape")

		route := rapid.SampledFrom([]string{"patch", "verify", "add"}).Draw(rt, "route")
		tooLarge := rapid.Bool().Draw(rt, "too_large")
		badShape := rapid.Bool().Draw(rt, "bad_shape")
		badValue := rapid.Bool().Draw(rt, "bad_value")
		missing := rapid.SampledFrom([]string{"", "unknown", "wrong_shape"}).Draw(rt, "id")
		refusal := rapid.Bool().Draw(rt, "refusal")

		id := known.ID
		switch missing {
		case "unknown":
			id = unknownID
		case "wrong_shape":
			id = wrongShape
		}

		var method, path, body string
		var want int
		var wantCode string
		switch route {
		case "patch":
			method, path = http.MethodPatch, pathBeneficiaries+"/"+id
			body = `{"trust_level":"TRUSTED"}` // refused: no check passed yet
			if !refusal {
				body = `{"label":"Auntie"}`
			}
			if badValue {
				body = `{"label":"` + sentinelText + `@x","trust_level":"TRUSTED"}`
			}
			if badShape {
				body = `{"label":7,"note":"` + sentinelText + `"}`
			}
		case "verify":
			method, path = http.MethodPost, pathBeneficiaries+"/"+id+"/verification"
			body = jsonText(rt, passingAnswers())
			if badValue {
				body = `{"answers":{"coercion":"` + sentinelText + `","acquaintance":"YES","secrecy":"NO"}}`
			}
			if badShape {
				body = `[` + `"` + sentinelText + `"]`
			}
		case "add":
			method, path = http.MethodPost, pathBeneficiaries
			body = `{"label":"Raj","identifier_masked":"` + benMasked(2) + `"}`
			if refusal {
				body = `{"label":"Raj","identifier_masked":"` + benMasked(1) + `"}` // a duplicate
			}
			if badValue {
				body = `{"label":"` + sentinelText + `1234567","identifier_masked":"` + benMasked(2) + `"}`
			}
			if badShape {
				body = `{"label":` + `5` + `}`
			}
			missing = "" // an add has no id
		}
		if tooLarge {
			body = padded(body, 64<<10+1)
		}

		// The order of the checks, written from Requirement 15.16.
		switch {
		case tooLarge:
			want, wantCode = http.StatusRequestEntityTooLarge, "too_large"
		case badShape:
			want, wantCode = http.StatusBadRequest, "invalid_request"
		case badValue:
			want, wantCode = http.StatusBadRequest, "invalid_field"
		case missing != "":
			want, wantCode = http.StatusNotFound, "not_found"
		case route == "patch" && refusal:
			want, wantCode = http.StatusConflict, "not_ready"
		case route == "add" && refusal:
			want, wantCode = http.StatusConflict, "duplicate_beneficiary"
		default:
			want = http.StatusOK
			if route == "add" {
				want = http.StatusCreated
			}
		}

		res := e.raw(method, path, body)
		if res.status != want {
			rt.Fatalf("%s %s with %.80q = %d %s, want %d %s", method, path, body, res.status, res.body, want, wantCode)
		}
		if want >= 400 {
			if code, _, _ := errorFields(rt, res); code != wantCode {
				rt.Fatalf("code = %q, want %q: %s", code, wantCode, res.body)
			}
		}
		checkFixedAnswer(rt, res, sentinelText, wrongShape, unknownID)
	})
}

// Requirement 15.7: a PATCH that fails several value checks reports the first one
// in the order label, trust_level, protection_level, is_late_night,
// active_unknown_call.
func TestPatchReportsTheFirstBadValueInOrder(t *testing.T) {
	order := []struct{ field, fragment string }{
		{"label", `"label":"a@b"`},
		{"trust_level", `"trust_level":"nope"`},
		{"protection_level", `"protection_level":"nope"`},
		{"is_late_night", `"is_late_night":"nope"`},
		{"active_unknown_call", `"active_unknown_call":"nope"`},
	}
	rapid.Check(t, func(rt *rapid.T) {
		e := newBenEnv(false)
		id := e.add(rt, "Aunt", benMasked(1), nil).ID
		picked := make([]bool, len(order))
		var parts []string
		first := -1
		for i := range order {
			picked[i] = rapid.Bool().Draw(rt, order[i].field)
			if picked[i] {
				parts = append(parts, order[i].fragment)
				if first < 0 {
					first = i
				}
			}
		}
		if first < 0 {
			return
		}
		// The three properties are checked first, so a request with only a bad switch also
		// needs one valid property to be about the switch.
		if !picked[0] && !picked[1] && !picked[2] {
			parts = append(parts, `"label":"Raj"`)
		}
		res := e.raw(http.MethodPatch, pathBeneficiaries+"/"+id, "{"+strings.Join(parts, ",")+"}")
		code, _, field := errorFields(rt, res)
		if res.status != http.StatusBadRequest || code != "invalid_field" || field != order[first].field {
			rt.Fatalf("PATCH {%s} = %d %s, want invalid_field naming %s", strings.Join(parts, ","), res.status, res.body, order[first].field)
		}
		checkFixedAnswer(rt, res)
	})
}
