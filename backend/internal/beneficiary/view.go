package beneficiary

import (
	"github.com/RahulKumar1119/rukpay/backend/internal/risk"
	"github.com/RahulKumar1119/rukpay/backend/internal/store"
)

// The six risk indicators, in the fixed order in which a View lists them
// (Requirement 19.5).
const (
	IndicatorAddedRecently      = "ADDED_RECENTLY"
	IndicatorAddedUnderPressure = "ADDED_UNDER_PRESSURE"
	IndicatorNotVerified        = "NOT_VERIFIED"
	IndicatorWaitingPeriod      = "WAITING_PERIOD"
	IndicatorFirstPaymentLarge  = "FIRST_PAYMENT_LARGE"
	IndicatorExtraCareOn        = "EXTRA_CARE_ON"
)

// recentHours is the age below which a recipient counts as added recently.
const recentHours = 24

// View is a saved recipient as the API shows it. It holds the masked identifier
// and nothing from which a raw one could be rebuilt. It never carries the payment
// count or the first payment amount.
type View struct {
	ID         string                `json:"beneficiary_id"`
	Label      string                `json:"label"`
	Identifier string                `json:"identifier_masked"`
	AddedAt    int64                 `json:"added_at"`
	AgeHours   int64                 `json:"age_hours"`
	Trust      store.TrustLevel      `json:"trust_level"`
	Protection store.ProtectionLevel `json:"protection_level"`
	Pressure   bool                  `json:"pressure_flag"`
	EligibleAt int64                 `json:"trust_eligible_at"`
	// Indicators is never null: it is an empty list when none applies.
	Indicators []string `json:"indicators"`
	VerifiedAt *int64   `json:"verified_at,omitempty"`
	// History is set only by Get, newest first, at most MaxHistory entries.
	History []store.HistoryEntry `json:"history,omitempty"`
}

// indicators lists the indicators that hold for rec at time now. It reads the
// record and the time and nothing else, so the same inputs give the same list.
func indicators(rec store.BeneficiaryRecord, now int64) []string {
	list := make([]string, 0, 6)
	if AgeHours(rec, now) < recentHours {
		list = append(list, IndicatorAddedRecently)
	}
	if rec.PressureFlag {
		list = append(list, IndicatorAddedUnderPressure)
	}
	if rec.VerifiedAt == nil {
		list = append(list, IndicatorNotVerified)
	}
	if now < EligibleAt(rec) {
		list = append(list, IndicatorWaitingPeriod)
	}
	if rec.FirstPaymentINR != nil && *rec.FirstPaymentINR >= risk.LargePaymentThreshold {
		list = append(list, IndicatorFirstPaymentLarge)
	}
	if rec.Protection == store.ProtectionExtraCare {
		list = append(list, IndicatorExtraCareOn)
	}
	return list
}

// NewView builds the View of rec at time now. With history it also carries the
// history entries, newest first. It copies what it needs, so the View shares no
// memory with the record.
func NewView(rec store.BeneficiaryRecord, now int64, withHistory bool) View {
	v := View{
		ID:         rec.ID,
		Label:      rec.Label,
		Identifier: rec.IdentifierMasked,
		AddedAt:    rec.AddedAt,
		AgeHours:   AgeHours(rec, now),
		Trust:      rec.Trust,
		Protection: rec.Protection,
		Pressure:   rec.PressureFlag,
		EligibleAt: EligibleAt(rec),
		Indicators: indicators(rec, now),
	}
	if rec.VerifiedAt != nil {
		at := *rec.VerifiedAt
		v.VerifiedAt = &at
	}
	if withHistory {
		entries := rec.History
		if len(entries) > MaxHistory {
			entries = entries[len(entries)-MaxHistory:]
		}
		for i := len(entries) - 1; i >= 0; i-- {
			v.History = append(v.History, entries[i])
		}
	}
	return v
}
