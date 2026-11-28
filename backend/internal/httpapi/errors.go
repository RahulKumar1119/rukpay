package httpapi

import (
	"encoding/json"
	"errors"
	"net/http"

	"github.com/RahulKumar1119/rukpay/backend/internal/beneficiary"
	"github.com/RahulKumar1119/rukpay/backend/internal/guardian"
	"github.com/RahulKumar1119/rukpay/backend/internal/risk"
	"github.com/RahulKumar1119/rukpay/backend/internal/store"
	"github.com/RahulKumar1119/rukpay/backend/internal/vault"
)

// Error codes in the body of every non-2xx response.
const (
	codeInvalidField      = "invalid_field"
	codeInvalidIdentifier = "invalid_identifier"
	codeInvalidRequest    = "invalid_request"
	codeForbidden         = "forbidden"
	codeNotFound          = "not_found"
	codeMethodNotAllowed  = "method_not_allowed"
	codeStateConflict     = "state_conflict"
	codeTooLarge          = "too_large"
	codeInternal          = "internal"

	// Codes of the saved recipient routes (Requirement 15.11).
	codeDuplicateBeneficiary = "duplicate_beneficiary"
	codeBeneficiaryLimit     = "beneficiary_limit"
	codeNotReady             = "not_ready"
)

// Calm messages for the error bodies. Each is fixed text: none is built from the
// request, the store or an error, so no submitted value, store text or stack
// trace can reach a response (Requirement 11.6).
const (
	msgInvalidAmount     = "Please check the amount and try again."
	msgInvalidAge        = "Please check how long ago the recipient was added and try again."
	msgInvalidRetries    = "Please check the number of retries and try again."
	msgInvalidField      = "Please check the payment details and try again."
	msgInvalidIdentifier = "One of the account details is not in the protected format. Please send masked details only."
	msgInvalidRequest    = "We could not read that request. Please check it and try again."
	msgForbidden         = "This approval link is not valid for this payment, or it has run out."
	msgNotFound          = "We could not find that payment."
	msgMethodNotAllowed  = "That action is not available here."
	msgStateConflict     = "This payment has already moved on. Here is where it stands now."
	msgTooLarge          = "That request is too large. Please try again with less information."
	msgInternal          = "Something went wrong on our side. Please try again in a moment."
	msgMissingVaultID    = "Please say which payment you mean."
)

// Calm messages of the saved recipient routes. Like the ones above, each is fixed
// text. None is built from the request, the path or a store error, so no
// submitted value, id, label or error text reaches a response (Requirement 24.4).
// The four "not ready" texts live in the beneficiary package, one for each cause.
const (
	msgFieldLabel             = "Please use a short nickname of up to 40 characters, with no long number and no @ sign."
	msgFieldIdentifier        = "Please send the recipient in the protected format only."
	msgFieldTrust             = "Please choose a valid trust setting."
	msgFieldProtection        = "Please choose a valid care setting."
	msgFieldSwitch            = "Please answer yes or no for the two switches."
	msgFieldAnswers           = "Please answer each question with Yes or No."
	msgFieldBeneficiaryID     = "That saved recipient could not be found. Please choose another one."
	msgBeneficiaryNotFound    = "We could not find that recipient."
	msgDuplicateBeneficiary   = "That recipient is already on your list."
	msgBeneficiaryLimit       = "Your list is full. Please remove a recipient before adding another."
	msgBeneficiaryStateChange = "This recipient was just changed. Here is how it looks now."
)

// The request properties that a saved recipient route can name in an error.
const (
	fieldTrust          = "trust_level"
	fieldProtection     = "protection_level"
	fieldLateNight      = "is_late_night"
	fieldUnknownCall    = "active_unknown_call"
	fieldAnswers        = "answers"
	fieldAnswerCoercion = "coercion"
	fieldAnswerKnown    = "acquaintance"
	fieldAnswerSecrecy  = "secrecy"
	fieldBeneficiaryID  = "beneficiary_id"
)

// errorDetail is the error object in every error body.
type errorDetail struct {
	Code    string `json:"code"`
	Message string `json:"message"`
	Field   string `json:"field,omitempty"`
}

// errorBody is the one shape of every non-2xx response. A 409 also carries the
// current View, so a client that lost a race can update its screen without
// another request (Requirement 2.6).
type errorBody struct {
	Error errorDetail `json:"error"`
	Vault *vault.View `json:"vault,omitempty"`
	// Beneficiary is the current saved recipient. Only a state_conflict of the
	// recipient routes sets it.
	Beneficiary *beneficiary.View `json:"beneficiary,omitempty"`
}

// errBadJSON stands for any body that is not valid JSON of the expected shape.
var errBadJSON = errors.New("httpapi: invalid JSON body")

// classify maps an error from the services to a status and an error body. Any
// error it does not know becomes a 500 with a fixed message.
func classify(err error) (int, errorBody) {
	var (
		conflict *vault.ConflictError
		invalid  *risk.ValidationError
		tooBig   *http.MaxBytesError
	)
	switch {
	case errors.As(err, &conflict):
		view := conflict.Current
		return http.StatusConflict, errorBody{
			Error: errorDetail{Code: codeStateConflict, Message: msgStateConflict},
			Vault: &view,
		}
	case errors.Is(err, vault.ErrInvalidBeneficiary):
		return http.StatusBadRequest, errorBody{Error: errorDetail{
			Code:    codeInvalidField,
			Message: msgFieldBeneficiaryID,
			Field:   fieldBeneficiaryID,
		}}
	case errors.As(err, &invalid):
		return http.StatusBadRequest, errorBody{Error: errorDetail{
			Code:    codeInvalidField,
			Message: invalidFieldMessage(invalid.Field),
			Field:   invalid.Field,
		}}
	case errors.Is(err, store.ErrUnmaskedIdentifier):
		return http.StatusBadRequest, errorBody{Error: errorDetail{Code: codeInvalidIdentifier, Message: msgInvalidIdentifier}}
	case errors.Is(err, errBadJSON), errors.Is(err, vault.ErrInvalidAnswers), errors.Is(err, guardian.ErrInvalidAction):
		return http.StatusBadRequest, errorBody{Error: errorDetail{Code: codeInvalidRequest, Message: msgInvalidRequest}}
	case errors.Is(err, guardian.ErrForbidden):
		return http.StatusForbidden, errorBody{Error: errorDetail{Code: codeForbidden, Message: msgForbidden}}
	case errors.Is(err, store.ErrNotFound), errors.Is(err, vault.ErrNotDemoMode):
		return http.StatusNotFound, errorBody{Error: errorDetail{Code: codeNotFound, Message: msgNotFound}}
	case errors.As(err, &tooBig):
		return http.StatusRequestEntityTooLarge, errorBody{Error: errorDetail{Code: codeTooLarge, Message: msgTooLarge}}
	default:
		return http.StatusInternalServerError, errorBody{Error: errorDetail{Code: codeInternal, Message: msgInternal}}
	}
}

// invalidFieldMessage returns the calm message for an invalid signal field.
func invalidFieldMessage(field string) string {
	switch field {
	case "amount_inr":
		return msgInvalidAmount
	case "beneficiary_age_hours":
		return msgInvalidAge
	case "rapid_retry_count":
		return msgInvalidRetries
	default:
		return msgInvalidField
	}
}

// writeJSON writes v as the response body with the given status. API responses
// can carry a guardian token, so they are never cached.
func writeJSON(w http.ResponseWriter, status int, v any) {
	body, err := json.Marshal(v)
	if err != nil {
		status = http.StatusInternalServerError
		body = []byte(`{"error":{"code":"` + codeInternal + `","message":"` + msgInternal + `"}}`)
	}
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(status)
	_, _ = w.Write(body)
}

// writeError classifies err and writes the matching error response.
func writeError(w http.ResponseWriter, err error) {
	status, body := classify(err)
	writeJSON(w, status, body)
}

// writeCode writes an error response for a condition that has no error value.
func writeCode(w http.ResponseWriter, status int, code, message string) {
	writeJSON(w, status, errorBody{Error: errorDetail{Code: code, Message: message}})
}

// fieldError says that one request property of a saved recipient route is not
// acceptable. It holds the property's name and nothing the caller sent.
type fieldError struct {
	field string
}

func (e *fieldError) Error() string { return "httpapi: invalid " + e.field }

// beneficiaryFieldMessage returns the fixed message for an invalid property.
func beneficiaryFieldMessage(field string) string {
	switch field {
	case beneficiary.FieldLabel:
		return msgFieldLabel
	case beneficiary.FieldIdentifierMasked:
		return msgFieldIdentifier
	case fieldTrust:
		return msgFieldTrust
	case fieldProtection:
		return msgFieldProtection
	case fieldLateNight, fieldUnknownCall:
		return msgFieldSwitch
	case fieldAnswers, fieldAnswerCoercion, fieldAnswerKnown, fieldAnswerSecrecy:
		return msgFieldAnswers
	default:
		return msgInvalidField
	}
}

// classifyBeneficiary maps an error from the recipient service, or from decoding
// a recipient request, to a status and an error body. Anything it does not know
// is a 500 with a fixed message, so a store error never reaches a response.
func classifyBeneficiary(err error) (int, errorBody) {
	var (
		conflict   *beneficiary.ConflictError
		refusal    *beneficiary.Refusal
		validation *beneficiary.ValidationError
		bad        *fieldError
		tooBig     *http.MaxBytesError
	)
	switch {
	case errors.As(err, &conflict):
		view := conflict.Current
		return http.StatusConflict, errorBody{
			Error:       errorDetail{Code: codeStateConflict, Message: msgBeneficiaryStateChange},
			Beneficiary: &view,
		}
	case errors.As(err, &refusal):
		return http.StatusConflict, errorBody{Error: errorDetail{Code: codeNotReady, Message: refusal.Message(), Field: refusal.Field}}
	case errors.As(err, &validation):
		return http.StatusBadRequest, errorBody{Error: errorDetail{
			Code:    codeInvalidField,
			Message: beneficiaryFieldMessage(validation.Field),
			Field:   validation.Field,
		}}
	case errors.As(err, &bad):
		return http.StatusBadRequest, errorBody{Error: errorDetail{
			Code:    codeInvalidField,
			Message: beneficiaryFieldMessage(bad.field),
			Field:   bad.field,
		}}
	case errors.Is(err, beneficiary.ErrDuplicate):
		return http.StatusConflict, errorBody{Error: errorDetail{Code: codeDuplicateBeneficiary, Message: msgDuplicateBeneficiary}}
	case errors.Is(err, beneficiary.ErrLimit):
		return http.StatusConflict, errorBody{Error: errorDetail{Code: codeBeneficiaryLimit, Message: msgBeneficiaryLimit}}
	case errors.Is(err, errBadJSON):
		return http.StatusBadRequest, errorBody{Error: errorDetail{Code: codeInvalidRequest, Message: msgInvalidRequest}}
	case errors.Is(err, store.ErrNotFound):
		return http.StatusNotFound, errorBody{Error: errorDetail{Code: codeNotFound, Message: msgBeneficiaryNotFound}}
	case errors.As(err, &tooBig):
		return http.StatusRequestEntityTooLarge, errorBody{Error: errorDetail{Code: codeTooLarge, Message: msgTooLarge}}
	default:
		return http.StatusInternalServerError, errorBody{Error: errorDetail{Code: codeInternal, Message: msgInternal}}
	}
}

// writeBeneficiaryError classifies err for a recipient route and writes it.
func writeBeneficiaryError(w http.ResponseWriter, err error) {
	status, body := classifyBeneficiary(err)
	writeJSON(w, status, body)
}
