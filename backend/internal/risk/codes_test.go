package risk

import (
	"reflect"
	"regexp"
	"sort"
	"testing"
)

var codeShape = regexp.MustCompile(`^[a-z]+(_[a-z]+)*$`)

// Every sentence of sentences.go has a code, and the table holds no sentence
// that is not in that file. A sentence added there without a code fails here.
func TestEverySentenceHasACodeAndNoCodeIsOrphaned(t *testing.T) {
	consts, problems := sentenceFile(t)
	if len(problems) != 0 {
		t.Fatalf("sentences.go has problems: %v", problems)
	}
	inFile := map[string]bool{}
	for name, sentence := range consts {
		inFile[sentence] = true
		if sentenceCodes[sentence] == "" {
			t.Errorf("the sentence %s (%q) has no code in sentenceCodes", name, sentence)
		}
	}
	for sentence := range sentenceCodes {
		if !inFile[sentence] {
			t.Errorf("sentenceCodes names %q, which is not a constant of sentences.go", sentence)
		}
	}
}

// A code is lower-case words joined by underscores, and no two sentences share one.
func TestSentenceCodesAreWellFormedAndUnique(t *testing.T) {
	seen := map[string]string{}
	for sentence, code := range sentenceCodes {
		if !codeShape.MatchString(code) {
			t.Errorf("code %q of %q is not lower-case snake case", code, sentence)
		}
		if other, dup := seen[code]; dup {
			t.Errorf("code %q is used by both %q and %q", code, other, sentence)
		}
		seen[code] = sentence
	}
}

// The codes themselves are pinned here by name, because a client shows a
// translation for each. Changing one is a change to the contract with every
// client, and this test is where that is noticed.
func TestShippedSentenceCodesDoNotChange(t *testing.T) {
	var got []string
	for _, code := range sentenceCodes {
		got = append(got, code)
	}
	sort.Strings(got)
	want := []string{
		"age_new", "age_recent", "amount_high", "amount_mid", "amount_top", "behaviour_cap", "care_list", "care_new",
		"daily_high", "daily_low", "deviation_high", "deviation_mid", "late_night", "repeat_high", "repeat_low",
		"retries_high", "retries_mid", "score_cap", "unknown_call", "velocity_high", "velocity_low", "velocity_mid",
	}
	if !reflect.DeepEqual(got, want) {
		t.Errorf("codes = %v, want %v", got, want)
	}
}

// Assess puts the code on every line of the explanation, and a Fraud_Pattern
// line carries its Signal_Id.
func TestAssessSetsTheCodeOfEveryLine(t *testing.T) {
	a, err := Assess(Input{Signals: Signals{AmountINR: 85000, BeneficiaryAgeHrs: 1, IsLateNight: true, ActiveUnknownCall: true, RapidRetryCount: 3}})
	if err != nil {
		t.Fatalf("Assess() error = %v", err)
	}
	var got []string
	for _, c := range a.Explanation {
		got = append(got, c.Signal+"="+c.Code)
	}
	want := []string{"amount=amount_top", "beneficiary_age=age_new", "late_night=late_night", "unknown_call=unknown_call", "rapid_retries=retries_high"}
	if !reflect.DeepEqual(got, want) {
		t.Errorf("signal=code = %v, want %v", got, want)
	}
}

func TestPatternLineCodeIsItsSignalID(t *testing.T) {
	c := Contribution{Signal: SignalPatternPrefix + "test_then_large", Points: 15, Reason: "Several small payments to this recipient were followed by a large one."}
	if got := codeFor(c); got != "pattern_test_then_large" {
		t.Errorf("codeFor(pattern line) = %q, want its Signal_Id", got)
	}
	if got := codeFor(Contribution{Signal: "amount", Reason: "Some sentence that is not shipped."}); got != "" {
		t.Errorf("codeFor(unknown sentence) = %q, want an empty code", got)
	}
}

// SentenceCodes hands out a copy.
func TestSentenceCodesReturnsACopy(t *testing.T) {
	m := SentenceCodes()
	for k := range m {
		m[k] = "changed"
	}
	for sentence, code := range sentenceCodes {
		if code == "changed" {
			t.Fatalf("changing the copy changed the table at %q", sentence)
		}
	}
}
