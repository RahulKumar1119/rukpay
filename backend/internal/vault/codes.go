package vault

import (
	"github.com/RahulKumar1119/rukpay/backend/internal/risk"
	"github.com/RahulKumar1119/rukpay/backend/internal/store"
)

// Stable codes for the reason of a vault (issue #12). The English reason stays
// as it is. Next to it the view carries ReasonCode, the shape of the sentence,
// and ReasonParts, the reasons that fill its gap, so that a client can write the
// sentence in another language. A code never changes once it is shipped. A test
// builds the English sentence back from the codes and checks it equals Reason,
// and the repo-wide test in repocheck checks the front end has a slot for each.
const (
	// CodeInstantPass and the codes after it name the shape of a reason whose
	// words are fixed. They carry no parts.
	CodeInstantPass = "instant_pass"
	CodeCheckPassed = "check_passed"
	CodeApproved    = "approved"
	CodeVetoed      = "vetoed"
	CodeExpired     = "expired"
	CodeReconfirmed = "reconfirmed"
	// CodeRealityCheck, CodeLocked and CodeLockedFromCheck name a sentence with
	// one gap, filled by the ReasonParts joined as "a", "a and b" or "a, b and c".
	CodeRealityCheck    = "reality_check"
	CodeLocked          = "locked"
	CodeLockedFromCheck = "locked_from_check"
)

// The codes of the reasons that fill the gap.
const (
	PartLargeAmount      = "large_amount"
	PartNewRecipient     = "new_recipient"
	PartFairlyNew        = "fairly_new_recipient"
	PartLateHour         = "late_hour"
	PartUnknownCall      = "unknown_call"
	PartQuickRetries     = "quick_retries"
	PartFallback         = "unusual_details"
	PartAnswerOnCall     = "answer_on_call"
	PartAnswerSecret     = "answer_secret"
	PartAnswerNotChecked = "answer_not_checked"
	PartVelocity         = "velocity"
	PartDaily            = "daily"
	PartRepeat           = "repeat"
	PartDeviation        = "deviation"
	PartCare             = "care"
	PartPattern          = "pattern"
)

// reasonPart is one reason in a sentence: its stable code and its English words.
type reasonPart struct {
	code string
	text string
}

// texts returns the English words of parts, in order.
func texts(parts []reasonPart) []string {
	out := make([]string, 0, len(parts))
	for _, p := range parts {
		out = append(out, p.text)
	}
	return out
}

// codes returns the codes of parts, in order, or nil for none.
func codes(parts []reasonPart) []string {
	if len(parts) == 0 {
		return nil
	}
	out := make([]string, 0, len(parts))
	for _, p := range parts {
		out = append(out, p.code)
	}
	return out
}

// reasonDetails returns the code and the parts that go with the text
// reasonForExplained returns for the same arguments. It follows the same
// branches, with the same fallback, so the two cannot disagree.
func reasonDetails(state store.VaultState, s risk.Signals, ex []risk.Contribution) (string, []string) {
	switch state {
	case store.StateInstantPass:
		return CodeInstantPass, nil
	case store.StateGuardianApproved:
		return CodeApproved, nil
	case store.StateVetoed:
		return CodeVetoed, nil
	case store.StateExpired:
		return CodeExpired, nil
	case store.StateRealityCheck, store.StateLocked15M:
		parts := append(signalParts(s), behaviourParts(ex)...)
		if len(parts) == 0 {
			parts = []reasonPart{{PartFallback, msgReasonFallback}}
		}
		if state == store.StateRealityCheck {
			return CodeRealityCheck, codes(parts)
		}
		return CodeLocked, codes(parts)
	}
	return "", nil
}

// setReason stores a reason with its codes on rec.
func setReason(rec *store.VaultRecord, text, code string, parts []string) {
	rec.Reason = text
	rec.ReasonCode = code
	rec.ReasonParts = parts
}
