package beneficiary

import (
	"context"
	"flag"
	"strconv"
	"strings"
	"sync"
	"time"

	"pgregory.net/rapid"

	"github.com/RahulKumar1119/rukpay/backend/internal/store"
)

// harnessMinChecks is the minimum number of generated inputs per property run
// (Requirement 27). rapid defaults to 100, so the flag is raised here instead of
// relying on -rapid.checks on the command line. A larger explicit value on the
// command line still wins. This one init covers every property test in the
// package.
const harnessMinChecks = 1000

func init() {
	f := flag.Lookup("rapid.checks")
	if f == nil {
		return
	}
	n, err := strconv.Atoi(f.Value.String())
	if err == nil && n >= harnessMinChecks {
		return
	}
	if err := flag.Set("rapid.checks", strconv.Itoa(harnessMinChecks)); err != nil {
		panic("beneficiary: raise rapid.checks: " + err.Error())
	}
}

// harnessEpoch is the fixed starting time of every test clock, a whole second.
func harnessEpoch() time.Time {
	return time.Date(2026, time.November, 21, 12, 0, 0, 0, time.UTC)
}

// testClock is a clock that tests move by hand. It is safe for concurrent use.
type testClock struct {
	mu  sync.Mutex
	now time.Time
}

func newTestClock() *testClock { return &testClock{now: harnessEpoch()} }

func (c *testClock) Now() time.Time {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.now
}

// AdvanceSeconds moves the clock forward by n seconds.
func (c *testClock) AdvanceSeconds(n int64) {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.now = c.now.Add(time.Duration(n) * time.Second)
}

// Unix is the clock reading in epoch seconds.
func (c *testClock) Unix() int64 { return c.Now().Unix() }

// env is one service with its store and clock.
type env struct {
	svc   *Service
	mem   *store.MemoryStore
	clock *testClock
}

func newEnv() *env {
	clock := newTestClock()
	mem := store.NewMemoryStoreWithClock(clock.Now)
	return &env{svc: New(mem, store.PayerKey, clock.Now), mem: mem, clock: clock}
}

// newEnvWith builds an env whose service talks to a wrapper around the store.
func newEnvWith(wrap func(store.BeneficiaryStore) store.BeneficiaryStore) *env {
	e := newEnv()
	e.svc = New(wrap(e.mem), store.PayerKey, e.clock.Now)
	return e
}

// add saves a recipient with a masked identifier made from n and returns its id.
func (e *env) add(tb rapid.TB, n int, pressure bool) string {
	tb.Helper()
	v, err := e.svc.Add(context.Background(), AddInput{
		Label:            "Friend " + strconv.Itoa(n%10),
		IdentifierMasked: maskedAccount(n),
		Pressure:         pressure,
	})
	if err != nil {
		tb.Fatalf("Add = %v, want nil", err)
	}
	return v.ID
}

// maskedAccount returns an account-format masked identifier that differs for
// each n from 0 to 9999.
func maskedAccount(n int) string {
	return "XXXX-XXXX-" + strings.Repeat("0", 4-len(strconv.Itoa(n%10000))) + strconv.Itoa(n%10000)
}

// record reads the raw stored record.
func (e *env) record(tb rapid.TB, id string) store.BeneficiaryRecord {
	tb.Helper()
	rec, err := e.mem.GetBeneficiary(context.Background(), store.PayerKey, id)
	if err != nil {
		tb.Fatalf("GetBeneficiary(%s) = %v, want nil", id, err)
	}
	return rec
}

// verify passes a check, so the recipient has a verified time.
func (e *env) verified(tb rapid.TB, id string) {
	tb.Helper()
	res, err := e.svc.Verify(context.Background(), id, Answers{Coercion: AnswerNo, Acquaintance: AnswerYes, Secrecy: AnswerNo})
	if err != nil || res.Outcome != OutcomePassed {
		tb.Fatalf("Verify = %+v, %v; want PASSED", res, err)
	}
}

func ptr[T any](v T) *T { return &v }

// trustGen draws a trust level.
func trustGen() *rapid.Generator[store.TrustLevel] {
	return rapid.SampledFrom([]store.TrustLevel{store.TrustNew, store.TrustTrusted})
}

// protectionGen draws a protection level.
func protectionGen() *rapid.Generator[store.ProtectionLevel] {
	return rapid.SampledFrom([]store.ProtectionLevel{store.ProtectionExtraCare, store.ProtectionStandard})
}

// recordGen draws a stored record that holds the two invariants: standard care
// only with trust, and trust only with a verified time. It also draws records
// with no verified time, a pressure flag, a history and a first payment.
func recordGen() *rapid.Generator[store.BeneficiaryRecord] {
	return rapid.Custom(func(t *rapid.T) store.BeneficiaryRecord {
		added := rapid.Int64Range(1_000_000, 2_000_000_000).Draw(t, "added")
		rec := store.BeneficiaryRecord{
			ID:               strings.Repeat("a", 32),
			Label:            rapid.SampledFrom([]string{"Aunt", "Shop", "Raj"}).Draw(t, "label"),
			IdentifierMasked: "XXXX-XXXX-1234",
			AddedAt:          added,
			Trust:            store.TrustNew,
			Protection:       store.ProtectionExtraCare,
			PressureFlag:     rapid.Bool().Draw(t, "pressure_flag"),
			Version:          rapid.IntRange(1, 1000).Draw(t, "version"),
			PaymentCount:     rapid.IntRange(0, 5).Draw(t, "payments"),
		}
		if rapid.Bool().Draw(t, "verified") {
			rec.VerifiedAt = ptr(added + rapid.Int64Range(0, 1_000_000).Draw(t, "verified_after"))
		}
		if rec.VerifiedAt != nil && rapid.Bool().Draw(t, "trusted") {
			rec.Trust = store.TrustTrusted
			rec.Protection = protectionGen().Draw(t, "protection")
		} else if rapid.Bool().Draw(t, "extra") {
			rec.Protection = store.ProtectionExtraCare
		}
		if rec.PaymentCount > 0 {
			rec.FirstPaymentINR = ptr(rapid.Int64Range(1, 100_000).Draw(t, "first_payment"))
		}
		return rec
	})
}

// nowGen draws a clock reading near the boundaries of a record's waiting
// periods: one second before and at each one, and a few other values.
func nowGen(rec store.BeneficiaryRecord) *rapid.Generator[int64] {
	normal := rec.AddedAt + WaitNormal
	pressure := rec.AddedAt + WaitPressure
	return rapid.OneOf(
		rapid.SampledFrom([]int64{
			rec.AddedAt, rec.AddedAt + 1,
			normal - 1, normal, normal + 1,
			pressure - 1, pressure, pressure + 1,
		}),
		rapid.Int64Range(rec.AddedAt, rec.AddedAt+2*WaitPressure),
	)
}
