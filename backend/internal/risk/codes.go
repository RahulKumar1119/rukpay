package risk

import "strings"

// The stable code of each sentence of sentences.go. A client that shows the
// explanation in another language reads Contribution.Code and not the English
// sentence. A code never changes once it is shipped, and two sentences never
// share one. A test parses sentences.go and checks that every constant has a code
// here, and the repo-wide test in repocheck checks that the front end has a
// translation slot for every code.
//
// A Fraud_Pattern line has no entry: its code is its Signal_Id, which already
// names the pattern and starts with SignalPatternPrefix.
var sentenceCodes = map[string]string{
	sentAmountMid:     "amount_mid",
	sentAmountHigh:    "amount_high",
	sentAmountTop:     "amount_top",
	sentAgeNew:        "age_new",
	sentAgeRecent:     "age_recent",
	sentLateNight:     "late_night",
	sentUnknownCall:   "unknown_call",
	sentRetriesMid:    "retries_mid",
	sentRetriesHigh:   "retries_high",
	sentVelocityLow:   "velocity_low",
	sentVelocityMid:   "velocity_mid",
	sentVelocityHigh:  "velocity_high",
	sentDailyLow:      "daily_low",
	sentDailyHigh:     "daily_high",
	sentRepeatLow:     "repeat_low",
	sentRepeatHigh:    "repeat_high",
	sentDeviationMid:  "deviation_mid",
	sentDeviationHigh: "deviation_high",
	sentBehaviourCap:  "behaviour_cap",
	sentScoreCap:      "score_cap",
	sentCareList:      "care_list",
	sentCareNew:       "care_new",
}

// SentenceCodes returns a copy of the sentence-to-code table, for tests and for
// tools that check a client against it.
func SentenceCodes() map[string]string {
	out := make(map[string]string, len(sentenceCodes))
	for sentence, code := range sentenceCodes {
		out[sentence] = code
	}
	return out
}

// codeFor returns the stable code of a Contribution: its Signal_Id for a
// Fraud_Pattern line, and the code of its sentence for every other line. It
// returns "" for a sentence that has no code, which a client reads as "show the
// sentence as it is".
func codeFor(c Contribution) string {
	if strings.HasPrefix(c.Signal, SignalPatternPrefix) {
		return c.Signal
	}
	return sentenceCodes[c.Reason]
}
