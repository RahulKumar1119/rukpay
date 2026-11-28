package httpapi

import (
	"net/http"
	"strings"
	"testing"
)

// padded returns body followed by spaces, so that the result is exactly size bytes.
func padded(body string, size int) string {
	return body + strings.Repeat(" ", size-len(body))
}

// Requirement 15.14: a body of exactly 64 KiB is read, one byte more is 413, for
// each of the three routes that take a body.
func TestBodySizeLimitOnTheRecipientRoutes(t *testing.T) {
	e := newBenEnv(false)
	id := e.add(t, "Aunt", benMasked(1), nil).ID
	const limit = 64 << 10
	routes := []struct {
		name, method, path, body string
		okStatus                 int
	}{
		{"add", http.MethodPost, pathBeneficiaries, `{"label":"Raj","identifier_masked":"XXXX-XXXX-0002"}`, http.StatusCreated},
		{"patch", http.MethodPatch, pathBeneficiaries + "/" + id, `{"label":"Auntie"}`, http.StatusOK},
		{"verification", http.MethodPost, pathBeneficiaries + "/" + id + "/verification",
			`{"answers":{"coercion":"NO","acquaintance":"YES","secrecy":"NO"}}`, http.StatusOK},
	}
	for _, r := range routes {
		exact := e.raw(r.method, r.path, padded(r.body, limit))
		if exact.status != r.okStatus {
			t.Errorf("%s with %d bytes = %d %s, want %d", r.name, limit, exact.status, exact.body, r.okStatus)
		}
		over := e.raw(r.method, r.path, padded(r.body, limit+1))
		if code, _, _ := errorFields(t, over); over.status != http.StatusRequestEntityTooLarge || code != "too_large" {
			t.Errorf("%s with %d bytes = %d %s, want 413 too_large", r.name, limit+1, over.status, over.body)
		}
	}
	// A body that is too large is refused before the id is looked up.
	unknown := strings.Repeat("c", 32)
	big := e.raw(http.MethodPatch, pathBeneficiaries+"/"+unknown, padded(`{"label":"x"}`, limit+1))
	if big.status != http.StatusRequestEntityTooLarge {
		t.Errorf("a large body for an unknown id = %d, want 413 first", big.status)
	}
}

// Requirement 15.15: a body that is empty, is not JSON, is not one object, has
// content after the object, or has a field of the wrong type is 400 invalid_request,
// and nothing is stored or changed.
func TestMalformedBodiesOnTheRecipientRoutes(t *testing.T) {
	e := newBenEnv(false)
	id := e.add(t, "Aunt", benMasked(1), nil).ID
	bodies := []string{
		``, ` `, `{`, `not json`, `[]`, `"text"`, `null`, `7`,
		`{"label":"Raj"} {"label":"Raj"}`, `{"label":"Raj"} x`, `{"label": 5}`,
	}
	targets := []struct{ method, path string }{
		{http.MethodPost, pathBeneficiaries},
		{http.MethodPatch, pathBeneficiaries + "/" + id},
		{http.MethodPost, pathBeneficiaries + "/" + id + "/verification"},
	}
	for _, target := range targets {
		for _, body := range bodies {
			if strings.HasSuffix(target.path, "/verification") && body == `{"label": 5}` {
				continue // a valid object for this route: it holds no answers, which is a different error
			}
			res := e.raw(target.method, target.path, body)
			if code, _, _ := errorFields(t, res); res.status != http.StatusBadRequest || code != "invalid_request" {
				t.Errorf("%s %s with body %q = %d %s, want 400 invalid_request", target.method, target.path, body, res.status, res.body)
			}
		}
	}
	list := e.do(t, http.MethodGet, pathBeneficiaries, nil)
	if !strings.Contains(string(list.body), `"label":"Aunt"`) || strings.Count(string(list.body), "beneficiary_id") != 1 {
		t.Errorf("a malformed body stored or changed something: %s", list.body)
	}
}

// Requirement 15.12: every preflight lists PATCH and DELETE with GET, POST and
// OPTIONS, and the other CORS rules are as before.
func TestCORSPreflightListsPatchAndDelete(t *testing.T) {
	e := newBenEnv(false)
	for _, path := range []string{pathBeneficiaries, pathBeneficiaries + "/" + strings.Repeat("a", 32), "/api/v1/transactions/evaluate"} {
		res := e.send(http.MethodOptions, path, nil, http.Header{"Origin": {harnessOrigin}})
		if res.status != http.StatusNoContent {
			t.Fatalf("OPTIONS %s = %d, want 204", path, res.status)
		}
		methods := res.header.Get("Access-Control-Allow-Methods")
		for _, m := range []string{"GET", "POST", "PATCH", "DELETE", "OPTIONS"} {
			if !strings.Contains(methods, m) {
				t.Errorf("OPTIONS %s allows %q, missing %s", path, methods, m)
			}
		}
		if got := res.header.Get("Access-Control-Allow-Headers"); got != "Content-Type" {
			t.Errorf("allowed headers = %q, want Content-Type", got)
		}
		if got := res.header.Get("Access-Control-Allow-Origin"); got != harnessOrigin {
			t.Errorf("allowed origin = %q, want %q", got, harnessOrigin)
		}
	}
	other := e.send(http.MethodOptions, pathBeneficiaries, nil, http.Header{"Origin": {"https://elsewhere.example"}})
	if other.header.Get("Access-Control-Allow-Origin") != "" {
		t.Errorf("a foreign origin got an allowed-origin header")
	}
}

// Requirement 15.13: a log line for a recipient route holds the method, the route
// pattern with {id} and the status, and no id, label, identifier or body, on
// success and on every error path.
func TestLogLinesOfTheRecipientRoutesHoldNoRecipientData(t *testing.T) {
	e := newBenEnv(false)
	const (
		label      = "SentinelLabelZq"
		identifier = "XXXX-XXXX-7391"
		note       = "SentinelBodyQx"
	)
	id := e.add(t, label, identifier, nil).ID
	one := pathBeneficiaries + "/" + id
	unknown := strings.Repeat("d", 32)

	e.do(t, http.MethodGet, pathBeneficiaries, nil)
	e.do(t, http.MethodGet, one, nil)
	e.do(t, http.MethodPatch, one, map[string]any{"label": "Renamed", "note": note})
	e.do(t, http.MethodPatch, one, map[string]any{"trust_level": "TRUSTED"}) // refused: not ready
	e.do(t, http.MethodPatch, one, map[string]any{"label": "a@b"})           // invalid field
	e.do(t, http.MethodPost, one+"/verification", passingAnswers())
	e.do(t, http.MethodGet, pathBeneficiaries+"/"+unknown, nil) // not found
	e.do(t, http.MethodPost, pathBeneficiaries, map[string]any{"label": label, "identifier_masked": identifier})
	e.raw(http.MethodPost, pathBeneficiaries, "not json")
	e.do(t, http.MethodDelete, one, nil)

	logs := e.logs.String()
	for _, secret := range []string{id, unknown, label, identifier, note, "Renamed", "XXXX", "SentinelBody"} {
		if strings.Contains(logs, secret) {
			t.Errorf("the log holds %q:\n%s", secret, logs)
		}
	}
	lines := strings.Split(strings.TrimSpace(logs), "\n")
	if len(lines) < 10 {
		t.Fatalf("log has %d lines, want one for each request", len(lines))
	}
	for _, line := range lines {
		if !strings.Contains(line, "/api/v1/beneficiaries") || !strings.HasSuffix(line, "vault=-") || !strings.Contains(line, "status=") {
			t.Errorf("unexpected log line %q", line)
		}
		if strings.Contains(line, "/api/v1/beneficiaries/") && !strings.Contains(line, "{id}") {
			t.Errorf("a log line names a path with no {id} placeholder: %q", line)
		}
	}
}
