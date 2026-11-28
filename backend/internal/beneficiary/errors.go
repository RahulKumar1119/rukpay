package beneficiary

import (
	"errors"
)

// The names of the request properties that an error can point at.
const (
	FieldLabel            = "label"
	FieldIdentifierMasked = "identifier_masked"
	FieldTrustLevel       = "trust_level"
	FieldProtectionLevel  = "protection_level"
)

// Cause is why a change was refused as "not ready".
type Cause string

// The four causes of a refusal (Requirements 16.2 to 16.4 and 16.9).
const (
	// CauseNotVerified: trust was asked for before any check was passed.
	CauseNotVerified Cause = "not_verified"
	// CauseWaiting: trust was asked for before the waiting period ended.
	CauseWaiting Cause = "waiting"
	// CausePressure: trust or standard care was asked for under pressure.
	CausePressure Cause = "pressure"
	// CauseStandardNeedsTrust: standard care was asked for a recipient that is not trusted.
	CauseStandardNeedsTrust Cause = "standard_needs_trust"
)

// Refusal says that a change is not allowed yet. Field names the refused
// property, "trust_level" or "protection_level". It holds no label, identifier
// or time, so its text is safe to log.
type Refusal struct {
	Cause Cause
	Field string
}

// Error returns a fixed text that names the cause only.
func (r *Refusal) Error() string { return "beneficiary: change not ready: " + string(r.Cause) }

// Message returns the fixed calm sentence for the cause. It is the same text on
// every response with that cause, and it holds no submitted value.
func (r *Refusal) Message() string {
	switch r.Cause {
	case CauseNotVerified:
		return msgNotReadyNotVerified
	case CauseWaiting:
		return msgNotReadyWaiting
	case CausePressure:
		return msgNotReadyPressure
	default:
		return msgNotReadyStandard
	}
}

// ConflictError says that another request changed the recipient first. Current is
// the recipient as it is now, without its history.
type ConflictError struct {
	Current View
}

// Error returns a fixed text.
func (*ConflictError) Error() string { return "beneficiary: changed by another request" }

// ValidationError says that one request field is not acceptable. Field is
// "label" or "identifier_masked", and "label" when both are at fault. It holds
// no value.
type ValidationError struct {
	Field string
}

// Error returns a fixed text that names the field only.
func (e *ValidationError) Error() string { return "beneficiary: invalid " + e.Field }

// Errors that the router turns into 409 answers, and the error for a missing
// recipient. ErrNotFound is the store's own value, so errors.Is works with both.
var (
	// ErrDuplicate: the masked identifier is already in the payer's list.
	ErrDuplicate = errors.New("beneficiary: duplicate identifier")
	// ErrLimit: the payer already has MaxBeneficiaries recipients.
	ErrLimit = errors.New("beneficiary: too many recipients")
)
