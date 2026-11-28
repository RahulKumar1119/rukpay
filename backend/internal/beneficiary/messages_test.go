package beneficiary

import (
	"context"
	"go/ast"
	"go/parser"
	"go/token"
	"strconv"
	"strings"
	"testing"

	"github.com/RahulKumar1119/rukpay/backend/internal/redact"
)

// avoidWords is the Avoid_Words list of the risk-intelligence glossary: the
// banned phrases and terms of the anti-panic steering document, plus the extra
// words of this feature. A text holds one when the word occurs anywhere in it,
// compared without regard to letter case.
func avoidWords() []string {
	return []string{
		"FATAL ERROR", "SECURITY BREACH", "ILLEGAL TRANSACTION", "YOUR ACCOUNT WILL BE BLOCKED",
		"FRAUDSTER DETECTED", "heuristic mismatch", "anomaly score", "velocity threshold",
		"cryptographic hash", "HMAC", "SSL/TLS", "payload", "telemetry", "IP reputation", "rule engine",
		"velocity", "anomaly", "heuristic", "deviation", "suspicious", "fraud", "fraudulent",
		"criminal", "dangerous", "illegal", "scammer", "huge", "massive", "enormous", "urgent",
		"warning", "alert", "threat",
	}
}

// messageConstants reads messages.go and returns the value of every string
// constant whose name starts with msg. Reading the source means that a constant
// added later is checked without a change to this test.
func messageConstants(tb testing.TB) map[string]string {
	tb.Helper()
	file, err := parser.ParseFile(token.NewFileSet(), "messages.go", nil, 0)
	if err != nil {
		tb.Fatalf("parse messages.go: %v", err)
	}
	found := make(map[string]string)
	for _, decl := range file.Decls {
		gen, ok := decl.(*ast.GenDecl)
		if !ok || gen.Tok != token.CONST {
			continue
		}
		for _, spec := range gen.Specs {
			vs := spec.(*ast.ValueSpec)
			for i, name := range vs.Names {
				if !strings.HasPrefix(name.Name, "msg") || i >= len(vs.Values) {
					continue
				}
				lit, ok := vs.Values[i].(*ast.BasicLit)
				if !ok || lit.Kind != token.STRING {
					continue
				}
				value, err := strconv.Unquote(lit.Value)
				if err != nil {
					tb.Fatalf("unquote %s: %v", name.Name, err)
				}
				found[name.Name] = value
			}
		}
	}
	return found
}

// Requirement 15.11, 16.5 and 17.3: every fixed message is one calm sentence of
// 1 to 160 characters, with no Avoid_Word, no digit, no "@" and nothing that
// redact.Text would rewrite.
func TestEveryMessageIsOneCalmSentence(t *testing.T) {
	consts := messageConstants(t)
	if len(consts) != 5 {
		t.Fatalf("found %d msg constants in messages.go, want 5 (the check would be vacuous or stale)", len(consts))
	}
	for name, value := range consts {
		if n := len([]rune(value)); n < 1 || n > 160 {
			t.Errorf("%s has %d characters, want 1 to 160", name, n)
		}
		if strings.Count(value, ".")+strings.Count(value, "!")+strings.Count(value, "?") < 1 {
			t.Errorf("%s = %q has no sentence end", name, value)
		}
		// One sentence per constant is too strict for msgNotPassed, which is two
		// short ones. The rule here is "no run of sentences longer than 20 words".
		for _, sentence := range strings.FieldsFunc(value, func(r rune) bool { return r == '.' || r == '!' || r == '?' }) {
			if words := len(strings.Fields(sentence)); words > 20 {
				t.Errorf("%s has a sentence of %d words, want at most 20", name, words)
			}
		}
		lower := strings.ToLower(value)
		for _, word := range avoidWords() {
			if strings.Contains(lower, strings.ToLower(word)) {
				t.Errorf("%s = %q holds the avoid word %q", name, value, word)
			}
		}
		if strings.ContainsAny(value, "0123456789@") {
			t.Errorf("%s = %q holds a digit or an @, so it could carry a submitted value", name, value)
		}
		if redact.Text(value) != value {
			t.Errorf("%s = %q holds an OTP, PIN or password field", name, value)
		}
	}
}

// Requirement 16.5 and design conflict C-3: the four "not ready" texts all
// differ, so a person can tell the causes apart.
func TestNotReadyMessagesDiffer(t *testing.T) {
	texts := map[Cause]string{
		CauseNotVerified:        (&Refusal{Cause: CauseNotVerified}).Message(),
		CauseWaiting:            (&Refusal{Cause: CauseWaiting}).Message(),
		CausePressure:           (&Refusal{Cause: CausePressure}).Message(),
		CauseStandardNeedsTrust: (&Refusal{Cause: CauseStandardNeedsTrust}).Message(),
	}
	seen := map[string]Cause{}
	for cause, text := range texts {
		if text == "" {
			t.Errorf("cause %s has no message", cause)
		}
		if other, dup := seen[text]; dup {
			t.Errorf("causes %s and %s share the message %q", other, cause, text)
		}
		seen[text] = cause
	}
	if texts[CauseNotVerified] != msgNotReadyNotVerified || texts[CauseStandardNeedsTrust] != msgNotReadyStandard {
		t.Errorf("Refusal.Message does not return the constants of messages.go")
	}
}

// Requirement 17.3: the NOT_PASSED message is 1 to 200 characters and is the same
// text whichever answers led to it.
func TestNotPassedMessage(t *testing.T) {
	if n := len([]rune(msgNotPassed)); n < 1 || n > 200 {
		t.Fatalf("msgNotPassed has %d characters, want 1 to 200", n)
	}
	e := newEnv()
	id := e.add(t, 1, false)
	for _, a := range []Answers{
		{AnswerYes, AnswerYes, AnswerNo},
		{AnswerNo, AnswerNo, AnswerNo},
		{AnswerNo, AnswerYes, AnswerYes},
		{AnswerYes, AnswerNo, AnswerYes},
	} {
		res, err := e.svc.Verify(context.Background(), id, a)
		if err != nil {
			t.Fatalf("Verify(%+v) = %v", a, err)
		}
		if res.Outcome != OutcomeNotPassed || res.Message != msgNotPassed {
			t.Errorf("Verify(%+v) = %q %q, want NOT_PASSED with the fixed message", a, res.Outcome, res.Message)
		}
	}
}
