package vault

import (
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"testing"
)

// frontendBlock returns the key-to-text pairs of one block of the `serverText`
// group of the front end's English dictionary. See the same helper in package
// risk.
func frontendBlock(tb testing.TB, name string) map[string]string {
	tb.Helper()
	path := filepath.Join("..", "..", "..", "frontend", "src", "lib", "copy.en.ts")
	data, err := os.ReadFile(path)
	if err != nil {
		tb.Fatalf("read %s: %v", path, err)
	}
	text := string(data)
	group := strings.Index(text, "serverText: {")
	if group < 0 {
		tb.Fatalf("%s has no serverText group", path)
	}
	start := strings.Index(text[group:], "    "+name+": {")
	if start < 0 {
		tb.Fatalf("%s has no serverText.%s block", path, name)
	}
	body := text[group+start+len("    "+name+": {"):]
	end := strings.Index(body, "\n    },")
	if end < 0 {
		tb.Fatalf("serverText.%s block does not end", name)
	}
	pairs := regexp.MustCompile(`(\w+):\s*("(?:[^"\\]|\\.)*"),`).FindAllStringSubmatch(body[:end], -1)
	out := map[string]string{}
	for _, p := range pairs {
		value, err := strconv.Unquote(p[2])
		if err != nil {
			tb.Fatalf("serverText.%s.%s is not a plain string: %v", name, p[1], err)
		}
		out[p[1]] = value
	}
	return out
}

// The front end keeps the English of each reason shape and each reason part, and
// it is the English this package writes. The tables in codes_test.go are checked
// against the real sentences by the rebuild tests, so checking the front end
// against them keeps all three in step.
func TestFrontendKeepsTheReasonSentencesInStep(t *testing.T) {
	shapes := frontendBlock(t, "reasonShape")
	for code, english := range englishShapes {
		want := strings.Replace(english, "%s", "{reasons}", 1)
		if got, ok := shapes[code]; !ok || got != want {
			t.Errorf("reason shape %q: the front end says %q (present %v), the server writes %q", code, got, ok, want)
		}
	}
	for code := range shapes {
		if _, ok := englishShapes[code]; !ok {
			t.Errorf("the front end has a reason shape %q, which the server never writes", code)
		}
	}

	parts := frontendBlock(t, "reasonPart")
	for code, english := range englishParts {
		if got, ok := parts[code]; !ok || got != english {
			t.Errorf("reason part %q: the front end says %q (present %v), the server writes %q", code, got, ok, english)
		}
	}
	for code := range parts {
		if _, ok := englishParts[code]; !ok {
			t.Errorf("the front end has a reason part %q, which the server never writes", code)
		}
	}
}
