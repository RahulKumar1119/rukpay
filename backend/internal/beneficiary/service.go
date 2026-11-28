package beneficiary

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"errors"
	"fmt"
	"sort"
	"strings"
	"unicode/utf8"

	"github.com/RahulKumar1119/rukpay/backend/internal/redact"
	"github.com/RahulKumar1119/rukpay/backend/internal/store"
)

// idBytes is the size of a Beneficiary_Id before hex encoding: 128 bits.
const idBytes = 16

// idAttempts is how many ids Add draws before it gives up on a collision.
const idAttempts = 3

// maxDigitRun is the longest run of decimal digits that a label may hold.
const maxDigitRun = 4

// AddInput is a request to save a recipient. Pressure is true when the person
// says it is late at night or that they are on a call with someone they do not
// know. IdentifierMasked must already be masked: the service refuses anything
// else.
type AddInput struct {
	Label            string
	IdentifierMasked string
	Pressure         bool
}

// VerifyResult is the answer to a verification: the outcome, a fixed calm
// message for NOT_PASSED, and the recipient as it is afterwards.
type VerifyResult struct {
	Outcome Outcome
	// Message is set for NOT_PASSED and empty for PASSED.
	Message string
	View    View
}

// Service keeps the saved recipients of one payer in a store.
type Service struct {
	store store.BeneficiaryStore
	payer string
	clock Clock
	// newID draws a Beneficiary_Id. Tests replace it to force a collision.
	newID func() (string, error)
}

// New returns a Service for payer. Every method reads the clock once, so one
// request uses one time for all it writes.
func New(s store.BeneficiaryStore, payer string, c Clock) *Service {
	return &Service{store: s, payer: payer, clock: c, newID: randomID}
}

// randomID returns 32 lower-case hexadecimal characters from crypto/rand.
func randomID() (string, error) {
	var b [idBytes]byte
	if _, err := rand.Read(b[:]); err != nil {
		return "", fmt.Errorf("beneficiary: draw id: %w", err)
	}
	return hex.EncodeToString(b[:]), nil
}

// ValidID reports whether id has the shape of a Beneficiary_Id: 32 lower-case
// hexadecimal characters.
func ValidID(id string) bool {
	if len(id) != 2*idBytes {
		return false
	}
	for i := 0; i < len(id); i++ {
		c := id[i]
		if (c < '0' || c > '9') && (c < 'a' || c > 'f') {
			return false
		}
	}
	return true
}

// ValidLabel trims label and reports whether it is acceptable: 1 to 40 Unicode
// characters, no run of more than four decimal digits, no "@", and unchanged by
// redact.Text. It returns the trimmed label, which is the one to store
// (Requirement 14.3).
func ValidLabel(label string) (string, bool) {
	trimmed := strings.TrimSpace(label)
	if !utf8.ValidString(trimmed) {
		return trimmed, false
	}
	n := utf8.RuneCountInString(trimmed)
	if n < 1 || n > MaxLabelRunes {
		return trimmed, false
	}
	if strings.ContainsRune(trimmed, '@') {
		return trimmed, false
	}
	run := 0
	for i := 0; i < len(trimmed); i++ {
		if trimmed[i] >= '0' && trimmed[i] <= '9' {
			run++
			if run > maxDigitRun {
				return trimmed, false
			}
		} else {
			run = 0
		}
	}
	if redact.Text(trimmed) != trimmed {
		return trimmed, false
	}
	return trimmed, true
}

// wrap adds the name of the operation to err. The text holds the operation and
// the store's own fixed text, and never a label, identifier or id.
func wrap(op string, err error) error {
	return fmt.Errorf("beneficiary %s: %w", op, err)
}

// Add saves a new recipient: trust NEW, extra care, no verified time, version 1,
// and one ADDED history entry. It returns a *ValidationError for a label or
// identifier that is not acceptable, ErrDuplicate for an identifier the payer has
// already saved (compared exactly, whatever the label), and ErrLimit when the
// payer already has MaxBeneficiaries. Nothing is stored in any of those cases.
//
// Add lists the payer's records and then creates one, so two simultaneous adds
// can pass the same check. That is an accepted case.
func (s *Service) Add(ctx context.Context, in AddInput) (View, error) {
	label, labelOK := ValidLabel(in.Label)
	idErr := store.ValidateMaskedIdentifier(in.IdentifierMasked)
	switch {
	case !labelOK:
		return View{}, &ValidationError{Field: FieldLabel}
	case idErr != nil:
		return View{}, &ValidationError{Field: FieldIdentifierMasked}
	}

	now := s.clock().Unix()
	existing, err := s.store.ListBeneficiaries(ctx, s.payer)
	if err != nil {
		return View{}, wrap("add", err)
	}
	for _, rec := range existing {
		if rec.IdentifierMasked == in.IdentifierMasked {
			return View{}, ErrDuplicate
		}
	}
	if len(existing) >= MaxBeneficiaries {
		return View{}, ErrLimit
	}

	for attempt := 0; attempt < idAttempts; attempt++ {
		id, err := s.newID()
		if err != nil {
			return View{}, wrap("add", err)
		}
		rec := store.BeneficiaryRecord{
			ID:               id,
			Label:            label,
			IdentifierMasked: in.IdentifierMasked,
			AddedAt:          now,
			Trust:            store.TrustNew,
			Protection:       store.ProtectionExtraCare,
			PressureFlag:     in.Pressure,
			Version:          1,
			History:          []store.HistoryEntry{{At: now, Kind: KindAdded}},
		}
		err = s.store.CreateBeneficiary(ctx, s.payer, rec)
		if err == nil {
			return NewView(rec, now, false), nil
		}
		if !errors.Is(err, store.ErrAlreadyExists) {
			return View{}, wrap("add", err)
		}
	}
	return View{}, wrap("add", store.ErrAlreadyExists)
}

// List returns the payer's recipients, earliest added first and then by id,
// without their history. It is an empty, non-nil list when there are none.
func (s *Service) List(ctx context.Context) ([]View, error) {
	now := s.clock().Unix()
	recs, err := s.store.ListBeneficiaries(ctx, s.payer)
	if err != nil {
		return nil, wrap("list", err)
	}
	sort.SliceStable(recs, func(i, j int) bool {
		if recs[i].AddedAt != recs[j].AddedAt {
			return recs[i].AddedAt < recs[j].AddedAt
		}
		return recs[i].ID < recs[j].ID
	})
	views := make([]View, 0, len(recs))
	for _, rec := range recs {
		views = append(views, NewView(rec, now, false))
	}
	return views, nil
}

// get reads one record. An id of the wrong shape is not stored, so it is answered
// as not found without a store call.
func (s *Service) get(ctx context.Context, op, id string) (store.BeneficiaryRecord, error) {
	if !ValidID(id) {
		return store.BeneficiaryRecord{}, wrap(op, store.ErrNotFound)
	}
	rec, err := s.store.GetBeneficiary(ctx, s.payer, id)
	if err != nil {
		return store.BeneficiaryRecord{}, wrap(op, err)
	}
	return rec, nil
}

// Get returns one recipient with its history, newest first. It returns an error
// that matches store.ErrNotFound for an id that is not stored, has expired or has
// the wrong shape.
func (s *Service) Get(ctx context.Context, id string) (View, error) {
	now := s.clock().Unix()
	rec, err := s.get(ctx, "get", id)
	if err != nil {
		return View{}, err
	}
	return NewView(rec, now, true), nil
}

// lostRace answers a write that failed on the version it read. It reads the
// record once more and returns a *ConflictError with the current View, or an
// error that matches store.ErrNotFound when the record is gone. It never retries
// the write (Requirement 15.10).
func (s *Service) lostRace(ctx context.Context, op, id string, now int64) error {
	cur, err := s.store.GetBeneficiary(ctx, s.payer, id)
	if err != nil {
		return wrap(op, err)
	}
	return &ConflictError{Current: NewView(cur, now, false)}
}

// write stores next with the version that was read. A lost race becomes a
// *ConflictError or a not-found error.
func (s *Service) write(ctx context.Context, op, id string, read, next store.BeneficiaryRecord, now int64) error {
	if err := Check(next); err != nil {
		return wrap(op, err)
	}
	err := s.store.ReplaceBeneficiary(ctx, s.payer, id, read.Version, next)
	switch {
	case err == nil:
		return nil
	case errors.Is(err, store.ErrConditionFailed):
		return s.lostRace(ctx, op, id, now)
	default:
		return wrap(op, err)
	}
}

// Patch applies a change to one recipient. It returns a *Refusal when a change is
// not allowed yet, a *ConflictError when another request changed the recipient
// first, and an error that matches store.ErrNotFound when it is not stored.
// A refused or lost request changes nothing.
func (s *Service) Patch(ctx context.Context, id string, req PatchRequest) (View, error) {
	now := s.clock().Unix()
	rec, err := s.get(ctx, "patch", id)
	if err != nil {
		return View{}, err
	}
	next, refusal := ApplyPatch(rec, req, now)
	if refusal != nil {
		return View{}, refusal
	}
	if err := s.write(ctx, "patch", id, rec, next, now); err != nil {
		return View{}, err
	}
	return NewView(next, now, false), nil
}

// Remove deletes one recipient and its history. A request that lost a race to a
// change gets a *ConflictError, and one that lost to another delete gets an
// error that matches store.ErrNotFound.
func (s *Service) Remove(ctx context.Context, id string) error {
	now := s.clock().Unix()
	rec, err := s.get(ctx, "remove", id)
	if err != nil {
		return err
	}
	err = s.store.DeleteBeneficiary(ctx, s.payer, id, rec.Version)
	switch {
	case err == nil:
		return nil
	case errors.Is(err, store.ErrConditionFailed):
		return s.lostRace(ctx, "remove", id, now)
	default:
		return wrap("remove", err)
	}
}

// Verify classifies the three answers and records only the outcome. The answers
// themselves are not stored, logged or returned (Requirement 17.5).
func (s *Service) Verify(ctx context.Context, id string, a Answers) (VerifyResult, error) {
	now := s.clock().Unix()
	rec, err := s.get(ctx, "verify", id)
	if err != nil {
		return VerifyResult{}, err
	}
	outcome := Classify(a)
	next := ApplyVerification(rec, outcome, now)
	if err := s.write(ctx, "verify", id, rec, next, now); err != nil {
		return VerifyResult{}, err
	}
	result := VerifyResult{Outcome: outcome, View: NewView(next, now, false)}
	if outcome == OutcomeNotPassed {
		result.Message = msgNotPassed
	}
	return result, nil
}
