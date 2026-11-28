package vault

import (
	"context"
	"strconv"
	"strings"
	"sync"

	"pgregory.net/rapid"

	"github.com/RahulKumar1119/rukpay/backend/internal/risk"
	"github.com/RahulKumar1119/rukpay/backend/internal/store"
)

// This file is the harness of the tests of payments that name a saved recipient.
// It wraps the beneficiary store so a test can fail a read, fail or interrupt the
// payment write, and see what was written, and it seeds recipients straight into
// the MemoryStore.

// logBeneficiaries wraps a BeneficiaryStore. It counts the reads and the
// replaces, keeps what each replace was given, and fails a read or a replace when
// getErr or replaceErr is set. A failed call never reaches the wrapped store. The
// hook runs once, just before the next replace, so a test can change the record
// between the service's read and its write.
type logBeneficiaries struct {
	store.BeneficiaryStore
	mu            sync.Mutex
	getErr        error
	replaceErr    error
	beforeReplace func()
	gets          int
	replaces      []store.BeneficiaryRecord
}

func (l *logBeneficiaries) GetBeneficiary(ctx context.Context, payer, id string) (store.BeneficiaryRecord, error) {
	l.mu.Lock()
	l.gets++
	fail := l.getErr
	l.mu.Unlock()
	if fail != nil {
		return store.BeneficiaryRecord{}, fail
	}
	return l.BeneficiaryStore.GetBeneficiary(ctx, payer, id)
}

func (l *logBeneficiaries) ReplaceBeneficiary(ctx context.Context, payer, id string, expected int, next store.BeneficiaryRecord) error {
	l.mu.Lock()
	l.replaces = append(l.replaces, next)
	hook := l.beforeReplace
	l.beforeReplace = nil
	fail := l.replaceErr
	l.mu.Unlock()
	if hook != nil {
		hook()
	}
	if fail != nil {
		return fail
	}
	return l.BeneficiaryStore.ReplaceBeneficiary(ctx, payer, id, expected, next)
}

func (l *logBeneficiaries) getCount() int {
	l.mu.Lock()
	defer l.mu.Unlock()
	return l.gets
}

func (l *logBeneficiaries) replaceCount() int {
	l.mu.Lock()
	defer l.mu.Unlock()
	return len(l.replaces)
}

// namedEnv is a history environment whose service also has a beneficiary store.
type namedEnv struct {
	*histEnv
	ben *logBeneficiaries
}

func newNamedEnv() *namedEnv {
	h := newHistEnv(false)
	ben := &logBeneficiaries{BeneficiaryStore: h.mem}
	h.svc.SetBeneficiaries(ben)
	return &namedEnv{histEnv: h, ben: ben}
}

// recipientSpec says what a seeded recipient looks like.
type recipientSpec struct {
	n          int   // makes the id and the identifier differ
	ageSeconds int64 // the clock minus the added time, which may be negative
	format     store.MaskFormat
	protection store.ProtectionLevel
	verified   bool
	pressure   bool
	payments   int
	history    int // entries already in the history
}

// maskedFor returns a masked identifier of the format, different for each n.
func maskedFor(format store.MaskFormat, n int) string {
	digits := strings.Repeat("0", 4-len(strconv.Itoa(n%10000))) + strconv.Itoa(n%10000)
	switch format {
	case store.MaskUPI:
		return "n***@okaxis" + strings.Repeat("a", n%3)
	case store.MaskPhone:
		return "+91-XXXXXX" + digits
	default:
		return "XXXX-XXXX-" + digits
	}
}

// seedRecipient writes a recipient into the MemoryStore, bypassing the service and
// the wrapper, and returns it as stored.
func (e *namedEnv) seedRecipient(tb rapid.TB, spec recipientSpec) store.BeneficiaryRecord {
	tb.Helper()
	trust := store.TrustNew
	protection := spec.protection
	if protection == store.ProtectionStandard {
		trust = store.TrustTrusted
	}
	rec := store.BeneficiaryRecord{
		ID:               padID(spec.n),
		Label:            "Aunt",
		IdentifierMasked: maskedFor(spec.format, spec.n),
		AddedAt:          histEpoch() - spec.ageSeconds,
		Trust:            trust,
		Protection:       protection,
		PressureFlag:     spec.pressure,
		Version:          1 + spec.n,
		PaymentCount:     spec.payments,
	}
	if spec.verified || trust == store.TrustTrusted {
		at := rec.AddedAt + 5
		rec.VerifiedAt = &at
	}
	if spec.payments > 0 {
		first := int64(1234)
		rec.FirstPaymentINR = &first
	}
	for i := 0; i < spec.history; i++ {
		rec.History = append(rec.History, store.HistoryEntry{At: rec.AddedAt + int64(i), Kind: "RENAMED"})
	}
	if err := e.mem.CreateBeneficiary(context.Background(), store.PayerKey, rec); err != nil {
		tb.Fatalf("seed recipient: %v", err)
	}
	stored, err := e.mem.GetBeneficiary(context.Background(), store.PayerKey, rec.ID)
	if err != nil {
		tb.Fatalf("read seeded recipient: %v", err)
	}
	return stored
}

// padID makes a 32-character lower-case hexadecimal id from n.
func padID(n int) string {
	s := strconv.FormatInt(int64(n)+0x1000, 16)
	return strings.Repeat("a", 32-len(s)) + s
}

// storedRecipient reads a recipient straight from the MemoryStore.
func (e *namedEnv) storedRecipient(tb rapid.TB, id string) store.BeneficiaryRecord {
	tb.Helper()
	rec, err := e.mem.GetBeneficiary(context.Background(), store.PayerKey, id)
	if err != nil {
		tb.Fatalf("read recipient %s: %v", id, err)
	}
	return rec
}

// recipientCare is what the engine reads from a stored recipient, written out again.
func recipientCare(rec store.BeneficiaryRecord) *risk.Recipient {
	return &risk.Recipient{Protection: rec.Protection, Verified: rec.VerifiedAt != nil, Pressure: rec.PressureFlag}
}

// ageOf is the whole hours from the added time to the epoch, never below 0,
// written out again.
func ageOf(rec store.BeneficiaryRecord) int64 {
	d := histEpoch() - rec.AddedAt
	if d < 0 {
		return 0
	}
	return d / 3600
}

// recipientSpecGen draws a recipient around the edges of the age rule.
func recipientSpecGen() *rapid.Generator[recipientSpec] {
	return rapid.Custom(func(t *rapid.T) recipientSpec {
		return recipientSpec{
			n: rapid.IntRange(1, 9000).Draw(t, "n"),
			ageSeconds: rapid.OneOf(
				rapid.SampledFrom([]int64{-86400, -3600, -1, 0, 1, 3599, 3600, 3601, 7199, 7200, 7201, 86399, 86400, 259199, 259200, 604800}),
				rapid.Int64Range(-100_000, 10_000_000),
			).Draw(t, "age_seconds"),
			format:     rapid.SampledFrom([]store.MaskFormat{store.MaskAccount, store.MaskUPI, store.MaskPhone}).Draw(t, "format"),
			protection: rapid.SampledFrom([]store.ProtectionLevel{store.ProtectionExtraCare, store.ProtectionStandard}).Draw(t, "protection"),
			verified:   rapid.Bool().Draw(t, "verified"),
			pressure:   rapid.Bool().Draw(t, "pressure"),
			payments:   rapid.IntRange(0, 3).Draw(t, "payments"),
			history:    rapid.SampledFrom([]int{0, 1, 10, 49, 50}).Draw(t, "history"),
		}
	})
}

// contextBackground is context.Background, named so the failure cases above read short.
func contextBackground() context.Context { return context.Background() }
