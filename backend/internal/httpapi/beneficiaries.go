package httpapi

import (
	"bytes"
	"encoding/json"
	"net/http"

	"github.com/RahulKumar1119/rukpay/backend/internal/beneficiary"
	"github.com/RahulKumar1119/rukpay/backend/internal/store"
)

// The handlers of the saved recipient routes. They share one order of checks
// (Requirement 15.16): the size of the body (the middleware), the shape of the
// body, the values of its fields, whether the id is stored, and last the refusals
// and conflicts. Every error is written from a fixed message by
// classifyBeneficiary, so none holds a submitted value, an id, a label or the text
// of a store error. No handler gives the log a recipient id: the routes are
// registered with handleQuiet.

// decodeObject reads the body of a recipient route and decodes it into dst. The
// body must be one JSON object: a body that is empty, is not JSON, is `null`, a
// list or any other value, holds anything after the object, or has a field of the
// wrong type is errBadJSON (Requirement 15.15).
func decodeObject(r *http.Request, dst any) error {
	body, err := readBody(r)
	if err != nil {
		return err
	}
	if trimmed := bytes.TrimSpace(body); len(trimmed) == 0 || trimmed[0] != '{' {
		return errBadJSON
	}
	return decodeBytes(body, dst)
}

// available reports whether the recipient service exists. Without a recipient
// store the routes answer 500 with the fixed message.
func (s *server) available(w http.ResponseWriter) bool {
	if s.beneficiaries == nil {
		writeCode(w, http.StatusInternalServerError, codeInternal, msgInternal)
		return false
	}
	return true
}

// listBeneficiaries answers with a bare JSON array of the payer's recipients,
// earliest added first and then by id, without their history. The array is empty,
// never null, when there are none (Requirement 15.2).
func (s *server) listBeneficiaries(w http.ResponseWriter, r *http.Request) {
	if !s.available(w) {
		return
	}
	views, err := s.beneficiaries.List(r.Context())
	if err != nil {
		writeBeneficiaryError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, views)
}

// addBody is the body of the add route. A field of the wrong JSON type is
// errBadJSON. A missing text field is "", which fails its rule.
type addBody struct {
	Label             string `json:"label"`
	IdentifierMasked  string `json:"identifier_masked"`
	IsLateNight       bool   `json:"is_late_night"`
	ActiveUnknownCall bool   `json:"active_unknown_call"`
}

// addBeneficiary saves a recipient and answers 201 with its View (Requirement 15.3).
func (s *server) addBeneficiary(w http.ResponseWriter, r *http.Request) {
	if !s.available(w) {
		return
	}
	var body addBody
	if err := decodeObject(r, &body); err != nil {
		writeBeneficiaryError(w, err)
		return
	}
	view, err := s.beneficiaries.Add(r.Context(), beneficiary.AddInput{
		Label:            body.Label,
		IdentifierMasked: body.IdentifierMasked,
		Pressure:         body.IsLateNight || body.ActiveUnknownCall,
	})
	if err != nil {
		writeBeneficiaryError(w, err)
		return
	}
	writeJSON(w, http.StatusCreated, view)
}

// getBeneficiary answers with one recipient and its history, newest first
// (Requirement 15.4).
func (s *server) getBeneficiary(w http.ResponseWriter, r *http.Request) {
	if !s.available(w) {
		return
	}
	view, err := s.beneficiaries.Get(r.Context(), idFrom(r))
	if err != nil {
		writeBeneficiaryError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, view)
}

// patchBody is the body of the patch route. The three properties are pointers, so
// an absent or null one counts as not held. The two switches stay raw, so that a
// value that is not exactly true or false can be named in the error (design
// conflict C-4).
type patchBody struct {
	Label             *string         `json:"label"`
	TrustLevel        *string         `json:"trust_level"`
	ProtectionLevel   *string         `json:"protection_level"`
	IsLateNight       json.RawMessage `json:"is_late_night"`
	ActiveUnknownCall json.RawMessage `json:"active_unknown_call"`
}

// switchValue reads a raw switch: absent means false, and the bytes true and
// false are the only other values accepted.
func switchValue(raw json.RawMessage) (value, ok bool) {
	switch string(bytes.TrimSpace(raw)) {
	case "", "false":
		return false, true
	case "true":
		return true, true
	}
	return false, false
}

// patchRequest checks the values of a patch body in the order label, trust_level,
// protection_level, is_late_night, active_unknown_call, and only then that one of
// the first three is held. The first problem is returned and nothing is changed.
func patchRequest(b patchBody) (beneficiary.PatchRequest, error) {
	var req beneficiary.PatchRequest
	if b.Label != nil {
		label, ok := beneficiary.ValidLabel(*b.Label)
		if !ok {
			return req, &fieldError{field: beneficiary.FieldLabel}
		}
		req.Label = &label
	}
	if b.TrustLevel != nil {
		level := store.TrustLevel(*b.TrustLevel)
		if level != store.TrustNew && level != store.TrustTrusted {
			return req, &fieldError{field: fieldTrust}
		}
		req.Trust = &level
	}
	if b.ProtectionLevel != nil {
		level := store.ProtectionLevel(*b.ProtectionLevel)
		if level != store.ProtectionExtraCare && level != store.ProtectionStandard {
			return req, &fieldError{field: fieldProtection}
		}
		req.Protection = &level
	}
	late, ok := switchValue(b.IsLateNight)
	if !ok {
		return req, &fieldError{field: fieldLateNight}
	}
	call, ok := switchValue(b.ActiveUnknownCall)
	if !ok {
		return req, &fieldError{field: fieldUnknownCall}
	}
	if req.Label == nil && req.Trust == nil && req.Protection == nil {
		return req, errBadJSON
	}
	req.Pressure = late || call
	return req, nil
}

// patchBeneficiary changes a recipient's nickname, trust or care and answers with
// the updated View without its history (Requirement 15.5).
func (s *server) patchBeneficiary(w http.ResponseWriter, r *http.Request) {
	if !s.available(w) {
		return
	}
	var body patchBody
	if err := decodeObject(r, &body); err != nil {
		writeBeneficiaryError(w, err)
		return
	}
	req, err := patchRequest(body)
	if err != nil {
		writeBeneficiaryError(w, err)
		return
	}
	view, err := s.beneficiaries.Patch(r.Context(), idFrom(r), req)
	if err != nil {
		writeBeneficiaryError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, view)
}

// removedBody is the answer to a delete. It holds no label, identifier or history.
type removedBody struct {
	Removed bool `json:"removed"`
}

// deleteBeneficiary removes a recipient and its history (Requirement 15.8).
func (s *server) deleteBeneficiary(w http.ResponseWriter, r *http.Request) {
	if !s.available(w) {
		return
	}
	if err := s.beneficiaries.Remove(r.Context(), idFrom(r)); err != nil {
		writeBeneficiaryError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, removedBody{Removed: true})
}

// verificationBody is the body of the verification route. The answers stay raw,
// so that an object that is missing, is not an object or holds an answer other
// than the exact strings YES and NO is named in the error (design conflict C-4).
type verificationBody struct {
	Answers json.RawMessage `json:"answers"`
}

// parseAnswers reads the answers object. A value that is not an object is named
// "answers". Otherwise the first of coercion, acquaintance and secrecy that is
// absent or is not exactly the string YES or NO is named. Other keys are ignored
// (Requirement 17.4).
func parseAnswers(raw json.RawMessage) (beneficiary.Answers, error) {
	var answers beneficiary.Answers
	trimmed := bytes.TrimSpace(raw)
	if len(trimmed) == 0 || trimmed[0] != '{' {
		return answers, &fieldError{field: fieldAnswers}
	}
	var object map[string]json.RawMessage
	if err := json.Unmarshal(trimmed, &object); err != nil {
		return answers, &fieldError{field: fieldAnswers}
	}
	read := func(key string) (beneficiary.Answer, error) {
		var text string
		value, present := object[key]
		if !present || json.Unmarshal(value, &text) != nil {
			return "", &fieldError{field: key}
		}
		switch beneficiary.Answer(text) {
		case beneficiary.AnswerYes, beneficiary.AnswerNo:
			return beneficiary.Answer(text), nil
		}
		return "", &fieldError{field: key}
	}
	var err error
	if answers.Coercion, err = read(fieldAnswerCoercion); err != nil {
		return answers, err
	}
	if answers.Acquaintance, err = read(fieldAnswerKnown); err != nil {
		return answers, err
	}
	if answers.Secrecy, err = read(fieldAnswerSecrecy); err != nil {
		return answers, err
	}
	return answers, nil
}

// verificationResponse is the answer to a verification: the outcome, a fixed calm
// message for NOT_PASSED only, and the recipient as it is afterwards. It holds no
// answer.
type verificationResponse struct {
	Outcome     beneficiary.Outcome `json:"outcome"`
	Message     string              `json:"message,omitempty"`
	Beneficiary beneficiary.View    `json:"beneficiary"`
}

// verifyBeneficiary records the outcome of the three questions (Requirement 17).
func (s *server) verifyBeneficiary(w http.ResponseWriter, r *http.Request) {
	if !s.available(w) {
		return
	}
	var body verificationBody
	if err := decodeObject(r, &body); err != nil {
		writeBeneficiaryError(w, err)
		return
	}
	answers, err := parseAnswers(body.Answers)
	if err != nil {
		writeBeneficiaryError(w, err)
		return
	}
	result, err := s.beneficiaries.Verify(r.Context(), idFrom(r), answers)
	if err != nil {
		writeBeneficiaryError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, verificationResponse{Outcome: result.Outcome, Message: result.Message, Beneficiary: result.View})
}
