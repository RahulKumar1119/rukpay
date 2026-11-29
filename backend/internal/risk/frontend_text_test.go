package risk

import (
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"testing"
)

// frontendBlock returns the key-to-text pairs of one block of the `serverText`
// group of the front end's English dictionary, such as "explanation". The file
// is read as text, so no TypeScript tooling is needed. It keeps the English the
// page holds for each code in step with the sentence this package writes.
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

// The English line the front end keeps for each explanation code is the sentence
// this package writes for it, and the front end has no code this package does not
// write. A reworded sentence, a new code or a removed one fails here until the
// dictionary of the front end is changed with it.
func TestFrontendKeepsTheExplanationSentencesInStep(t *testing.T) {
	front := frontendBlock(t, "explanation")
	want := map[string]string{}
	for sentence, code := range SentenceCodes() {
		want[code] = sentence
	}
	for _, p := range Patterns() {
		want[SignalPatternPrefix+p.ID] = p.Reason
	}
	for code, sentence := range want {
		got, ok := front[code]
		if !ok {
			t.Errorf("the front end has no line for the code %q (%q)", code, sentence)
			continue
		}
		if got != sentence {
			t.Errorf("code %q: the front end says %q, the engine writes %q", code, got, sentence)
		}
	}
	for code := range front {
		if _, ok := want[code]; !ok {
			t.Errorf("the front end has a line for %q, which the engine never writes", code)
		}
	}
}
