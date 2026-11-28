package beneficiary

// Every user-facing string of this package is a constant named msg... in this
// file. Each is one calm sentence of 1 to 160 characters with no Avoid_Word and
// no submitted value, and a test reads this file and checks them all
// (Requirements 15.11, 16.5 and 17.3).
//
// There are four texts for a "not ready" answer, one for each cause, and they
// all differ (design conflict C-3).
const (
	// msgNotPassed goes with the outcome NOT_PASSED. It is the same text for all
	// seven combinations of answers that lead to it, so it says nothing about
	// which answer was the cause.
	msgNotPassed = "Thank you for being careful. RukPay will keep extra care on this recipient and wait longer before it can be trusted."

	msgNotReadyNotVerified = "Please check this recipient first. Answer the three short questions before trusting them."
	msgNotReadyWaiting     = "Trust is earned slowly. Please wait a little longer before trusting this recipient."
	msgNotReadyPressure    = "Please make this change when you are calm and nobody is rushing you."
	msgNotReadyStandard    = "Extra care stays on until this recipient is trusted."
)
