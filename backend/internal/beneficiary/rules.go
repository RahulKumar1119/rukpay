// Package beneficiary holds the rules and the service for the saved recipients
// of the demo payer: adding one, trusting it slowly, checking it with three
// questions, and keeping a short history of what happened to it.
//
// Everything that decides a result is a pure function of a record, a request
// and the current time (rules.go). The service (service.go) only reads a
// record, calls one of those functions and writes the answer back with the
// version it read. Nothing here logs, reads a clock of its own or keeps state
// between calls.
package beneficiary

import (
	"errors"
	"math"
	"time"

	"github.com/RahulKumar1119/rukpay/backend/internal/store"
)

// Limits and waiting periods (Requirements 14, 16 and 19).
const (
	// WaitNormal is how long a recipient must have been saved before it can be
	// trusted: 72 hours, in seconds.
	WaitNormal int64 = 72 * 3600
	// WaitPressure is the same wait when the recipient was added under pressure:
	// 168 hours, in seconds.
	WaitPressure int64 = 168 * 3600
	// MaxBeneficiaries is how many unexpired recipients the payer may keep.
	MaxBeneficiaries = 50
	// MaxHistory is how many history entries a recipient keeps.
	MaxHistory = 50
	// MaxLabelRunes is the longest label, in Unicode characters.
	MaxLabelRunes = 40
)

// Clock reports the current time. It has the shape of vault.Clock, so the
// router passes the same function to both.
type Clock func() time.Time

// The nine kinds of history entry (Requirement 19.1), in the fixed order in
// which the entries of one request are appended.
const (
	KindAdded                 = "ADDED"
	KindVerified              = "VERIFIED"
	KindVerificationNotPassed = "VERIFICATION_NOT_PASSED"
	KindTrusted               = "TRUSTED"
	KindTrustRemoved          = "TRUST_REMOVED"
	KindProtectionRaised      = "PROTECTION_RAISED"
	KindProtectionLowered     = "PROTECTION_LOWERED"
	KindRenamed               = "RENAMED"
	KindPayment               = "PAYMENT"
)

// kindOrder is the order in which the entries of one request are appended,
// whatever order the changes ran in (Requirement 19.1).
var kindOrder = [...]string{
	KindAdded,
	KindVerified,
	KindVerificationNotPassed,
	KindTrusted,
	KindTrustRemoved,
	KindProtectionRaised,
	KindProtectionLowered,
	KindRenamed,
	KindPayment,
}

// PatchRequest is a change to a saved recipient. A nil field is not asked for.
// Pressure is true when the person says it is late at night or that they are on
// a call with someone they do not know; the router has already checked both
// flags.
type PatchRequest struct {
	Label      *string
	Trust      *store.TrustLevel
	Protection *store.ProtectionLevel
	Pressure   bool
}

// Answer is the answer to one verification question: "YES" or "NO".
type Answer string

// The two valid answers.
const (
	AnswerYes Answer = "YES"
	AnswerNo  Answer = "NO"
)

// Answers holds the three answers in the order the questions are asked.
type Answers struct {
	Coercion     Answer
	Acquaintance Answer
	Secrecy      Answer
}

// Outcome is the result of a verification.
type Outcome string

// The two outcomes.
const (
	OutcomePassed    Outcome = "PASSED"
	OutcomeNotPassed Outcome = "NOT_PASSED"
)

// Classify turns three answers into an outcome. Only "no" to coercion, "yes" to
// acquaintance and "no" to secrecy pass. Any other value, including a string
// that is neither YES nor NO, does not pass (Requirement 17.1).
func Classify(a Answers) Outcome {
	if a.Coercion == AnswerNo && a.Acquaintance == AnswerYes && a.Secrecy == AnswerNo {
		return OutcomePassed
	}
	return OutcomeNotPassed
}

// copyRecord returns a record that shares no memory with rec.
func copyRecord(rec store.BeneficiaryRecord) store.BeneficiaryRecord {
	if rec.VerifiedAt != nil {
		v := *rec.VerifiedAt
		rec.VerifiedAt = &v
	}
	if rec.FirstPaymentINR != nil {
		v := *rec.FirstPaymentINR
		rec.FirstPaymentINR = &v
	}
	if rec.History != nil {
		rec.History = append([]store.HistoryEntry{}, rec.History...)
	}
	return rec
}

// AgeHours is the whole hours from the added time to now, rounded down and
// never below 0. It is exact for any pair of int64 values.
func AgeHours(rec store.BeneficiaryRecord, now int64) int64 {
	if now <= rec.AddedAt {
		return 0
	}
	// For now > AddedAt the difference fits in a uint64 whatever the signs are.
	diff := uint64(now) - uint64(rec.AddedAt)
	return int64(diff / 3600)
}

// EligibleAt is the first second at which the recipient may be trusted: the
// added time plus the waiting period for the stored pressure flag. It stops at
// the largest int64 instead of wrapping.
func EligibleAt(rec store.BeneficiaryRecord) int64 {
	wait := WaitNormal
	if rec.PressureFlag {
		wait = WaitPressure
	}
	if rec.AddedAt > math.MaxInt64-wait {
		return math.MaxInt64
	}
	return rec.AddedAt + wait
}

// Check reports a violation of the two invariants of Requirement 16.10:
// STANDARD protection implies TRUSTED, and TRUSTED implies a verified time.
func Check(rec store.BeneficiaryRecord) error {
	if rec.Protection == store.ProtectionStandard && rec.Trust != store.TrustTrusted {
		return errors.New("beneficiary: standard protection without trust")
	}
	if rec.Trust == store.TrustTrusted && rec.VerifiedAt == nil {
		return errors.New("beneficiary: trust without a verified time")
	}
	return nil
}

// events records which changes a request made, so that their history entries
// can be appended in the fixed order of kindOrder.
type events map[string]bool

// withEntries appends one entry for each event, in the fixed order, at time now.
// A payment entry carries its amount. The list keeps the last MaxHistory entries
// (Requirement 19.2).
func withEntries(rec store.BeneficiaryRecord, ev events, now, amount int64) store.BeneficiaryRecord {
	for _, kind := range kindOrder {
		if !ev[kind] {
			continue
		}
		entry := store.HistoryEntry{At: now, Kind: kind}
		if kind == KindPayment {
			entry.AmountINR = amount
		}
		rec.History = append(rec.History, entry)
	}
	if over := len(rec.History) - MaxHistory; over > 0 {
		rec.History = append([]store.HistoryEntry{}, rec.History[over:]...)
	}
	return rec
}

// changes names the events for the difference between two records of one
// recipient: trust, protection and label, judged on the net result.
func changes(before, after store.BeneficiaryRecord) events {
	ev := events{}
	if before.Trust == store.TrustNew && after.Trust == store.TrustTrusted {
		ev[KindTrusted] = true
	}
	if before.Trust == store.TrustTrusted && after.Trust == store.TrustNew {
		ev[KindTrustRemoved] = true
	}
	if before.Protection == store.ProtectionStandard && after.Protection == store.ProtectionExtraCare {
		ev[KindProtectionRaised] = true
	}
	if before.Protection == store.ProtectionExtraCare && after.Protection == store.ProtectionStandard {
		ev[KindProtectionLowered] = true
	}
	if before.Label != after.Label {
		ev[KindRenamed] = true
	}
	return ev
}

// ApplyPatch applies the label, the trust level and the protection level of req,
// in that order, each judged against the record that the earlier changes left.
// It returns the next record, with the history entries of what really changed,
// or the Refusal for the first change that is not allowed. A refusal returns no
// record, so nothing in the request is applied (Requirements 15.6 and 16).
//
// Asking for TRUSTED on a record that is already trusted runs the same three
// checks and, when they pass, changes nothing.
func ApplyPatch(rec store.BeneficiaryRecord, req PatchRequest, now int64) (store.BeneficiaryRecord, *Refusal) {
	next := copyRecord(rec)

	if req.Label != nil {
		next.Label = *req.Label
	}

	if req.Trust != nil {
		switch *req.Trust {
		case store.TrustNew:
			next.Trust = store.TrustNew
			next.Protection = store.ProtectionExtraCare
		case store.TrustTrusted:
			switch {
			case rec.VerifiedAt == nil:
				return store.BeneficiaryRecord{}, &Refusal{Cause: CauseNotVerified, Field: FieldTrustLevel}
			case now < EligibleAt(rec):
				return store.BeneficiaryRecord{}, &Refusal{Cause: CauseWaiting, Field: FieldTrustLevel}
			case req.Pressure:
				return store.BeneficiaryRecord{}, &Refusal{Cause: CausePressure, Field: FieldTrustLevel}
			}
			if next.Trust == store.TrustNew {
				next.Trust = store.TrustTrusted
				// A new grant starts at standard care unless the same request asks
				// for extra care, which the next step then restores.
				next.Protection = store.ProtectionStandard
			}
		}
	}

	if req.Protection != nil {
		switch *req.Protection {
		case store.ProtectionExtraCare:
			next.Protection = store.ProtectionExtraCare
		case store.ProtectionStandard:
			switch {
			case req.Pressure:
				return store.BeneficiaryRecord{}, &Refusal{Cause: CausePressure, Field: FieldProtectionLevel}
			case next.Trust == store.TrustNew:
				return store.BeneficiaryRecord{}, &Refusal{Cause: CauseStandardNeedsTrust, Field: FieldProtectionLevel}
			}
			next.Protection = store.ProtectionStandard
		}
	}

	return withEntries(next, changes(rec, next), now, 0), nil
}

// ApplyVerification records the outcome of a verification. PASSED sets the
// verified time to now and changes nothing else. NOT_PASSED sets the pressure
// flag, takes trust away and puts extra care on, and leaves the verified time
// as it was. Neither outcome depends on which answers led to it (Requirement
// 17.5).
func ApplyVerification(rec store.BeneficiaryRecord, out Outcome, now int64) store.BeneficiaryRecord {
	next := copyRecord(rec)
	ev := events{}
	if out == OutcomePassed {
		stamp := now
		next.VerifiedAt = &stamp
		ev[KindVerified] = true
		return withEntries(next, ev, now, 0)
	}
	next.PressureFlag = true
	next.Trust = store.TrustNew
	next.Protection = store.ProtectionExtraCare
	ev = changes(rec, next)
	ev[KindVerificationNotPassed] = true
	return withEntries(next, ev, now, 0)
}

// WithPayment records a payment that names the recipient: one more payment, the
// amount of the first one, and a PAYMENT history entry with the amount.
func WithPayment(rec store.BeneficiaryRecord, now, amount int64) store.BeneficiaryRecord {
	next := copyRecord(rec)
	if next.PaymentCount == 0 {
		first := amount
		next.FirstPaymentINR = &first
	}
	if next.PaymentCount < math.MaxInt {
		next.PaymentCount++
	}
	return withEntries(next, events{KindPayment: true}, now, amount)
}
