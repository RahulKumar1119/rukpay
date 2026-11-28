package beneficiary

import (
	"context"
	"errors"
	"reflect"
	"strings"
	"sync/atomic"
	"testing"

	"github.com/RahulKumar1119/rukpay/backend/internal/store"
)

var errBoom = errors.New("boom: store is down")

// flakyStore wraps a store and fails or watches chosen calls.
type flakyStore struct {
	store.BeneficiaryStore
	getErr, listErr, createErr, replaceErr, deleteErr error
	beforeReplace                                     func()
	calls                                             atomic.Int64
}

func (f *flakyStore) CreateBeneficiary(ctx context.Context, payer string, rec store.BeneficiaryRecord) error {
	f.calls.Add(1)
	if f.createErr != nil {
		return f.createErr
	}
	return f.BeneficiaryStore.CreateBeneficiary(ctx, payer, rec)
}

func (f *flakyStore) GetBeneficiary(ctx context.Context, payer, id string) (store.BeneficiaryRecord, error) {
	f.calls.Add(1)
	if f.getErr != nil {
		return store.BeneficiaryRecord{}, f.getErr
	}
	return f.BeneficiaryStore.GetBeneficiary(ctx, payer, id)
}

func (f *flakyStore) ListBeneficiaries(ctx context.Context, payer string) ([]store.BeneficiaryRecord, error) {
	f.calls.Add(1)
	if f.listErr != nil {
		return nil, f.listErr
	}
	return f.BeneficiaryStore.ListBeneficiaries(ctx, payer)
}

func (f *flakyStore) ReplaceBeneficiary(ctx context.Context, payer, id string, expected int, next store.BeneficiaryRecord) error {
	f.calls.Add(1)
	if f.beforeReplace != nil {
		hook := f.beforeReplace
		f.beforeReplace = nil
		hook()
	}
	if f.replaceErr != nil {
		return f.replaceErr
	}
	return f.BeneficiaryStore.ReplaceBeneficiary(ctx, payer, id, expected, next)
}

func (f *flakyStore) DeleteBeneficiary(ctx context.Context, payer, id string, expected int) error {
	f.calls.Add(1)
	if f.deleteErr != nil {
		return f.deleteErr
	}
	return f.BeneficiaryStore.DeleteBeneficiary(ctx, payer, id, expected)
}

// flaky builds an env whose service talks to a flakyStore over the memory store.
func flaky(t *testing.T) (*env, *flakyStore) {
	t.Helper()
	var f *flakyStore
	e := newEnvWith(func(inner store.BeneficiaryStore) store.BeneficiaryStore {
		f = &flakyStore{BeneficiaryStore: inner}
		return f
	})
	return e, f
}

func addIn(label, identifier string, pressure bool) AddInput {
	return AddInput{Label: label, IdentifierMasked: identifier, Pressure: pressure}
}

func TestAddRefusesADuplicateIdentifierWhateverTheLabel(t *testing.T) {
	e := newEnv()
	ctx := context.Background()
	if _, err := e.svc.Add(ctx, addIn("Aunt", "r***@okaxis", false)); err != nil {
		t.Fatalf("first Add = %v", err)
	}
	if _, err := e.svc.Add(ctx, addIn("Someone else", "r***@okaxis", false)); !errors.Is(err, ErrDuplicate) {
		t.Fatalf("second Add = %v, want ErrDuplicate", err)
	}
	// The comparison is exact, so another letter case is another identifier.
	if _, err := e.svc.Add(ctx, addIn("Upper", "R***@okaxis", false)); err != nil {
		t.Fatalf("Add with another letter case = %v, want nil", err)
	}
	if list, _ := e.mem.ListBeneficiaries(ctx, store.PayerKey); len(list) != 2 {
		t.Fatalf("stored %d records, want 2", len(list))
	}
}

func TestAddRefusesTheFiftyFirstRecord(t *testing.T) {
	e := newEnv()
	ctx := context.Background()
	for i := 0; i < MaxBeneficiaries; i++ {
		if _, err := e.svc.Add(ctx, addIn("Friend", maskedAccount(i), false)); err != nil {
			t.Fatalf("Add %d = %v", i, err)
		}
	}
	if _, err := e.svc.Add(ctx, addIn("One more", maskedAccount(5000), false)); !errors.Is(err, ErrLimit) {
		t.Fatalf("Add 51 = %v, want ErrLimit", err)
	}
	// A duplicate is reported as a duplicate, even when the list is full.
	if _, err := e.svc.Add(ctx, addIn("Again", maskedAccount(0), false)); !errors.Is(err, ErrDuplicate) {
		t.Fatalf("duplicate on a full list = %v, want ErrDuplicate", err)
	}
	if list, _ := e.mem.ListBeneficiaries(ctx, store.PayerKey); len(list) != MaxBeneficiaries {
		t.Fatalf("stored %d records, want %d", len(list), MaxBeneficiaries)
	}
}

func TestAddRetriesAnIdCollision(t *testing.T) {
	e := newEnv()
	ctx := context.Background()
	first, err := e.svc.Add(ctx, addIn("Aunt", maskedAccount(1), false))
	if err != nil {
		t.Fatalf("Add = %v", err)
	}

	fresh := strings.Repeat("c", 32)
	draws := []string{first.ID, first.ID, fresh}
	next := 0
	e.svc.newID = func() (string, error) {
		id := draws[next]
		next++
		return id, nil
	}
	view, err := e.svc.Add(ctx, addIn("Raj", maskedAccount(2), false))
	if err != nil || view.ID != fresh || next != 3 {
		t.Fatalf("Add after two collisions = %q, %v after %d draws; want %q on the third", view.ID, err, next, fresh)
	}

	// Three collisions in a row give up and store nothing new.
	next = 0
	draws = []string{first.ID, first.ID, first.ID}
	if _, err := e.svc.Add(ctx, addIn("Neha", maskedAccount(3), false)); !errors.Is(err, store.ErrAlreadyExists) {
		t.Fatalf("Add after three collisions = %v, want an already-exists error", err)
	}
	if list, _ := e.mem.ListBeneficiaries(ctx, store.PayerKey); len(list) != 2 {
		t.Fatalf("stored %d records, want 2", len(list))
	}
}

func TestPressureFlagComesFromTheAddContext(t *testing.T) {
	e := newEnv()
	ctx := context.Background()
	calm, _ := e.svc.Add(ctx, addIn("Calm", maskedAccount(1), false))
	hurried, _ := e.svc.Add(ctx, addIn("Hurried", maskedAccount(2), true))

	if calm.Pressure || calm.EligibleAt != calm.AddedAt+WaitNormal {
		t.Errorf("calm view = %+v, want no flag and a 72-hour wait", calm)
	}
	if !hurried.Pressure || hurried.EligibleAt != hurried.AddedAt+WaitPressure {
		t.Errorf("hurried view = %+v, want the flag and a 168-hour wait", hurried)
	}
	rec := e.record(t, hurried.ID)
	if rec.Trust != store.TrustNew || rec.Protection != store.ProtectionExtraCare || rec.Version != 1 ||
		rec.VerifiedAt != nil || rec.PaymentCount != 0 || rec.FirstPaymentINR != nil || !rec.PressureFlag {
		t.Errorf("new record = %+v", rec)
	}
	if got := hurried.Indicators; !reflect.DeepEqual(got, []string{"ADDED_RECENTLY", "ADDED_UNDER_PRESSURE", "NOT_VERIFIED", "WAITING_PERIOD", "EXTRA_CARE_ON"}) {
		t.Errorf("indicators = %v", got)
	}
}

func TestListIsOrderedByAddedTimeThenId(t *testing.T) {
	e := newEnv()
	ctx := context.Background()
	var ids []string
	for i := 0; i < 3; i++ {
		ids = append(ids, e.add(t, i, false))
	}
	e.clock.AdvanceSeconds(60)
	late := e.add(t, 9, false)
	views, err := e.svc.List(ctx)
	if err != nil || len(views) != 4 {
		t.Fatalf("List = %d views, %v", len(views), err)
	}
	for i := 1; i < 3; i++ {
		if views[i-1].AddedAt != views[i].AddedAt || views[i-1].ID >= views[i].ID {
			t.Errorf("records added together are not in id order: %s then %s", views[i-1].ID, views[i].ID)
		}
	}
	if views[3].ID != late {
		t.Errorf("the record added later is not last")
	}
	empty, err := newEnv().svc.List(ctx)
	if err != nil || empty == nil || len(empty) != 0 {
		t.Errorf("List on an empty store = %v, %v; want an empty non-nil list", empty, err)
	}
}

func TestConflictCarriesTheCurrentView(t *testing.T) {
	e, f := flaky(t)
	ctx := context.Background()
	id := e.add(t, 1, false)

	// Another request changes the record between this one's read and write.
	f.beforeReplace = func() {
		rec := e.record(t, id)
		rec.Label = "Changed elsewhere"
		if err := e.mem.ReplaceBeneficiary(ctx, store.PayerKey, id, rec.Version, rec); err != nil {
			t.Fatalf("competing write: %v", err)
		}
	}
	label := "Mine"
	_, err := e.svc.Patch(ctx, id, PatchRequest{Label: &label})

	var conflict *ConflictError
	if !errors.As(err, &conflict) {
		t.Fatalf("Patch = %v, want a ConflictError", err)
	}
	if conflict.Current.Label != "Changed elsewhere" || conflict.Current.ID != id || conflict.Current.History != nil {
		t.Errorf("conflict view = %+v, want the current record without history", conflict.Current)
	}
	if got := e.record(t, id).Label; got != "Changed elsewhere" {
		t.Errorf("label = %q: the lost request must change nothing", got)
	}
}

func TestLostRaceAgainstADeleteIsNotFound(t *testing.T) {
	e, f := flaky(t)
	ctx := context.Background()
	id := e.add(t, 1, false)
	f.beforeReplace = func() {
		rec := e.record(t, id)
		if err := e.mem.DeleteBeneficiary(ctx, store.PayerKey, id, rec.Version); err != nil {
			t.Fatalf("competing delete: %v", err)
		}
	}
	label := "Mine"
	if _, err := e.svc.Patch(ctx, id, PatchRequest{Label: &label}); !errors.Is(err, store.ErrNotFound) {
		t.Fatalf("Patch after a delete = %v, want not found", err)
	}
}

func TestNotFoundForWrongShapeAndForExpiredRecords(t *testing.T) {
	e, f := flaky(t)
	ctx := context.Background()
	id := e.add(t, 1, false)
	before := f.calls.Load()

	for _, bad := range []string{"", "abc", strings.ToUpper(id), id + "0", id[:31], strings.Repeat("g", 32), "../" + id[3:]} {
		label := "x"
		if _, err := e.svc.Get(ctx, bad); !errors.Is(err, store.ErrNotFound) {
			t.Errorf("Get(%q) = %v, want not found", bad, err)
		}
		if _, err := e.svc.Patch(ctx, bad, PatchRequest{Label: &label}); !errors.Is(err, store.ErrNotFound) {
			t.Errorf("Patch(%q) = %v, want not found", bad, err)
		}
		if err := e.svc.Remove(ctx, bad); !errors.Is(err, store.ErrNotFound) {
			t.Errorf("Remove(%q) = %v, want not found", bad, err)
		}
		if _, err := e.svc.Verify(ctx, bad, Answers{}); !errors.Is(err, store.ErrNotFound) {
			t.Errorf("Verify(%q) = %v, want not found", bad, err)
		}
	}
	if got := f.calls.Load(); got != before {
		t.Errorf("a wrongly shaped id reached the store %d times, want 0", got-before)
	}

	// Past its 30 days the record is expired, which reads as not stored.
	e.clock.AdvanceSeconds(store.BeneficiaryTTLSeconds + 1)
	if _, err := e.svc.Get(ctx, id); !errors.Is(err, store.ErrNotFound) {
		t.Errorf("Get of an expired record = %v, want not found", err)
	}
	if err := e.svc.Remove(ctx, id); !errors.Is(err, store.ErrNotFound) {
		t.Errorf("Remove of an expired record = %v, want not found", err)
	}
}

func TestStoreFailuresChangeNothingAndLeakNothing(t *testing.T) {
	e, f := flaky(t)
	ctx := context.Background()
	id := e.add(t, 1, false)
	before := e.record(t, id)
	label := "Secret label"

	check := func(name string, err error) {
		t.Helper()
		if !errors.Is(err, errBoom) {
			t.Errorf("%s = %v, want the store error", name, err)
			return
		}
		for _, leaked := range []string{label, id, "XXXX", "Friend"} {
			if strings.Contains(err.Error(), leaked) {
				t.Errorf("%s error %q leaks %q", name, err, leaked)
			}
		}
	}

	f.getErr = errBoom
	_, err := e.svc.Get(ctx, id)
	check("Get", err)
	_, err = e.svc.Patch(ctx, id, PatchRequest{Label: &label})
	check("Patch read", err)
	check("Remove read", e.svc.Remove(ctx, id))
	_, err = e.svc.Verify(ctx, id, Answers{})
	check("Verify read", err)
	f.getErr = nil

	f.listErr = errBoom
	_, err = e.svc.List(ctx)
	check("List", err)
	_, err = e.svc.Add(ctx, addIn(label, maskedAccount(9), false))
	check("Add list", err)
	f.listErr = nil

	f.createErr = errBoom
	_, err = e.svc.Add(ctx, addIn(label, maskedAccount(9), false))
	check("Add create", err)
	f.createErr = nil

	f.replaceErr = errBoom
	_, err = e.svc.Patch(ctx, id, PatchRequest{Label: &label})
	check("Patch write", err)
	_, err = e.svc.Verify(ctx, id, Answers{Coercion: AnswerNo, Acquaintance: AnswerYes, Secrecy: AnswerNo})
	check("Verify write", err)
	f.replaceErr = nil

	f.deleteErr = errBoom
	check("Remove write", e.svc.Remove(ctx, id))
	f.deleteErr = nil

	if after := e.record(t, id); !reflect.DeepEqual(before, after) {
		t.Errorf("a failed request changed the record:\nbefore %+v\nafter  %+v", before, after)
	}
	if list, _ := e.mem.ListBeneficiaries(ctx, store.PayerKey); len(list) != 1 {
		t.Errorf("stored %d records, want 1: a failed add must store nothing", len(list))
	}
}

func TestGetReturnsHistoryNewestFirst(t *testing.T) {
	e := newEnv()
	ctx := context.Background()
	id := e.add(t, 1, false)
	e.clock.AdvanceSeconds(10)
	label := "Renamed"
	if _, err := e.svc.Patch(ctx, id, PatchRequest{Label: &label}); err != nil {
		t.Fatalf("Patch = %v", err)
	}
	view, err := e.svc.Get(ctx, id)
	if err != nil || len(view.History) != 2 {
		t.Fatalf("Get = %+v, %v", view, err)
	}
	if view.History[0].Kind != "RENAMED" || view.History[1].Kind != "ADDED" {
		t.Errorf("history = %+v, want RENAMED then ADDED", view.History)
	}
	list, _ := e.svc.List(ctx)
	if list[0].History != nil {
		t.Errorf("List carries history")
	}
}

func TestRemoveDeletesTheRecordAndItsHistory(t *testing.T) {
	e := newEnv()
	ctx := context.Background()
	id := e.add(t, 1, false)
	if err := e.svc.Remove(ctx, id); err != nil {
		t.Fatalf("Remove = %v", err)
	}
	if _, err := e.svc.Get(ctx, id); !errors.Is(err, store.ErrNotFound) {
		t.Fatalf("Get after Remove = %v, want not found", err)
	}
	if err := e.svc.Remove(ctx, id); !errors.Is(err, store.ErrNotFound) {
		t.Fatalf("second Remove = %v, want not found", err)
	}
}

func TestPatchRefusalChangesNothing(t *testing.T) {
	e := newEnv()
	ctx := context.Background()
	id := e.add(t, 1, false)
	before := e.record(t, id)
	label := "Renamed too"
	_, err := e.svc.Patch(ctx, id, PatchRequest{Label: &label, Trust: ptr(store.TrustTrusted)})
	var refusal *Refusal
	if !errors.As(err, &refusal) || refusal.Cause != CauseNotVerified || refusal.Field != FieldTrustLevel {
		t.Fatalf("Patch = %v, want a not_verified refusal", err)
	}
	if after := e.record(t, id); !reflect.DeepEqual(before, after) {
		t.Fatalf("a refused PATCH changed the record, so the label change was applied too")
	}
}

func TestTrustIsGrantedAfterACheckAndTheWait(t *testing.T) {
	e := newEnv()
	ctx := context.Background()
	id := e.add(t, 1, false)
	e.verified(t, id)
	ask := PatchRequest{Trust: ptr(store.TrustTrusted)}

	e.clock.AdvanceSeconds(WaitNormal - 1)
	if _, err := e.svc.Patch(ctx, id, ask); err == nil {
		t.Fatalf("trust was granted one second early")
	}
	e.clock.AdvanceSeconds(1)
	view, err := e.svc.Patch(ctx, id, ask)
	if err != nil {
		t.Fatalf("Patch at the boundary = %v", err)
	}
	if view.Trust != store.TrustTrusted || view.Protection != store.ProtectionStandard {
		t.Fatalf("view = %+v, want TRUSTED STANDARD", view)
	}
}
