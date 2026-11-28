package beneficiary

import (
	"context"
	"encoding/json"
	"errors"
	"regexp"
	"strings"
	"testing"
	"unicode/utf8"

	"pgregory.net/rapid"

	"github.com/RahulKumar1119/rukpay/backend/internal/redact"
	"github.com/RahulKumar1119/rukpay/backend/internal/store"
)

var fiveDigits = regexp.MustCompile(`[0-9]{5}`)

// wantLabelOK is Requirement 14.3 written out again from scratch.
func wantLabelOK(label string) (string, bool) {
	trimmed := strings.TrimSpace(label)
	n := utf8.RuneCountInString(trimmed)
	ok := utf8.ValidString(trimmed) && n >= 1 && n <= 40 &&
		!fiveDigits.MatchString(trimmed) && !strings.Contains(trimmed, "@") && redact.Text(trimmed) == trimmed
	return trimmed, ok
}

// labelGen draws labels that sit on both sides of every rule: padded with white
// space, empty, 40 and 41 characters, multi-byte characters, digit runs of 4 and
// 5, an @, and text that redact.Text would rewrite.
func labelGen() *rapid.Generator[string] {
	pad := rapid.SampledFrom([]string{"", " ", "  ", "\t", "\n "})
	word := rapid.OneOf(
		rapid.StringMatching(`[A-Za-z ]{0,45}`),
		rapid.StringN(0, 45, 90),
		rapid.SampledFrom([]string{
			"", strings.Repeat("a", 40), strings.Repeat("a", 41), strings.Repeat("é", 40), strings.Repeat("é", 41),
			strings.Repeat("日", 40), "Raj 1234", "Raj 12345", "Raj 1234 5678", "a@b", "my pin: 4821", "OTP=1234", "password x",
			"Aunt\u00a0", "\u00a0Aunt", "bad\xffbyte",
		}),
	)
	return rapid.Custom(func(t *rapid.T) string {
		return pad.Draw(t, "pad_left") + word.Draw(t, "word") + pad.Draw(t, "pad_right")
	})
}

// Feature: risk-intelligence, Property 26: Labels and identifiers are checked and never kept raw
//
// A label is accepted exactly when the rules of Requirement 14.3 say so, and the
// trimmed label is the one stored. A raw account number, UPI id or phone number is
// refused whatever the label, naming the identifier, and a refusal stores nothing.
// What is stored holds the masked identifier and no raw text.
//
// **Validates: Requirements 14.3, 14.4, 14.9**
func TestLabelsAndIdentifiersAreCheckedAndNeverKeptRaw(t *testing.T) {
	rapid.Check(t, func(rt *rapid.T) {
		ctx := context.Background()
		e := newEnv()
		label := labelGen().Draw(rt, "label")
		masked := rapid.SampledFrom([]string{"XXXX-XXXX-4821", "+91-XXXXXX3210", "r***@okaxis"}).Draw(rt, "masked")
		raw := rapid.SampledFrom([]string{
			"", "123456789012", "4821", "9876543210", "+919876543210", "rahul@okaxis", "XXXX-XXXX-482", "XXXX-XXXX-4821 ",
			" r***@okaxis", "xxxx-xxxx-4821", "r**@okaxis", "r***@",
		}).Draw(rt, "raw")
		useRaw := rapid.Bool().Draw(rt, "use_raw")
		identifier := masked
		if useRaw {
			identifier = raw
		}

		trimmed, labelOK := wantLabelOK(label)
		if got, ok := ValidLabel(label); ok != labelOK || got != trimmed {
			rt.Fatalf("ValidLabel(%q) = %q, %v; want %q, %v", label, got, ok, trimmed, labelOK)
		}
		identifierOK := store.ValidateMaskedIdentifier(identifier) == nil
		if useRaw && identifierOK && raw != "" && raw != "xxxx-xxxx-4821" {
			// None of the raw forms in the list is a masked one, except that the
			// masked patterns are case-sensitive and the list holds a lower-case twin.
			rt.Fatalf("the raw form %q passed the identifier check", raw)
		}

		view, err := e.svc.Add(ctx, AddInput{Label: label, IdentifierMasked: identifier})
		list, listErr := e.mem.ListBeneficiaries(ctx, store.PayerKey)
		if listErr != nil {
			rt.Fatalf("list: %v", listErr)
		}

		switch {
		case !labelOK:
			assertRefused(rt, err, FieldLabel, list)
		case !identifierOK:
			assertRefused(rt, err, FieldIdentifierMasked, list)
		default:
			if err != nil {
				rt.Fatalf("Add(%q, %q) = %v, want nil", label, identifier, err)
			}
			if len(list) != 1 || list[0].Label != trimmed || list[0].IdentifierMasked != identifier {
				rt.Fatalf("stored %+v, want label %q identifier %q", list, trimmed, identifier)
			}
			if view.Label != trimmed {
				rt.Fatalf("view label = %q, want the trimmed %q", view.Label, trimmed)
			}
		}

		// Nothing raw is in the stored record, its JSON or the view.
		for _, rec := range list {
			stored, _ := json.Marshal(rec)
			shown, _ := json.Marshal(NewView(rec, e.clock.Unix(), true))
			for _, text := range []string{string(stored), string(shown)} {
				if useRaw && raw != "" && len(raw) > 4 && strings.Contains(text, raw) {
					rt.Fatalf("the raw text %q is in %s", raw, text)
				}
			}
		}
	})
}

// assertRefused checks that err is a ValidationError for field and that nothing
// was stored.
func assertRefused(tb rapid.TB, err error, field string, list []store.BeneficiaryRecord) {
	tb.Helper()
	var verr *ValidationError
	if !errors.As(err, &verr) || verr.Field != field {
		tb.Fatalf("Add error = %v, want a ValidationError for %s", err, field)
	}
	if len(list) != 0 {
		tb.Fatalf("a refused add stored %d records", len(list))
	}
}

// Requirement 14.3: the edges of the label rules, as plain examples.
func TestLabelEdges(t *testing.T) {
	cases := []struct {
		label string
		ok    bool
	}{
		{strings.Repeat("a", 40), true},
		{strings.Repeat("a", 41), false},
		{strings.Repeat("é", 40), true},
		{strings.Repeat("é", 41), false},
		{"  Aunt  ", true},
		{"   ", false},
		{"", false},
		{"Raj 1234", true},
		{"Raj 12345", false},
		{"Raj 1234 5678", true},
		{"a@b", false},
		{"OTP: 1234", false},
	}
	for _, c := range cases {
		if _, ok := ValidLabel(c.label); ok != c.ok {
			t.Errorf("ValidLabel(%q) = %v, want %v", c.label, ok, c.ok)
		}
	}
}

// Requirement 14.3: both fields at fault names the label.
func TestBothFieldsAtFaultNamesLabel(t *testing.T) {
	e := newEnv()
	_, err := e.svc.Add(context.Background(), AddInput{Label: "", IdentifierMasked: "123456789012"})
	var verr *ValidationError
	if !errors.As(err, &verr) || verr.Field != FieldLabel {
		t.Fatalf("Add error = %v, want a ValidationError for label", err)
	}
}
