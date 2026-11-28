package httpapi

import (
	"context"
	"encoding/json"
	"log"
	"net/http"
	"sort"
	"strconv"
	"strings"
	"sync"

	"pgregory.net/rapid"

	"github.com/RahulKumar1119/rukpay/backend/internal/beneficiary"
	"github.com/RahulKumar1119/rukpay/backend/internal/store"
)

// This file is the harness of the tests of the saved recipient routes: an
// environment with the beneficiary store switched on, a store wrapper that can
// change a record between a read and a write, and small helpers that add a
// recipient and read what comes back.

const pathBeneficiaries = "/api/v1/beneficiaries"

// hookBeneficiaries wraps a BeneficiaryStore. A hook runs once, just before the next
// replace or delete reaches the wrapped store, so a test can change the record
// after the service has read it.
type hookBeneficiaries struct {
	store.BeneficiaryStore
	mu            sync.Mutex
	beforeReplace func()
	beforeDelete  func()
	getErr        error
	listErr       error
}

func (h *hookBeneficiaries) ReplaceBeneficiary(ctx context.Context, payer, id string, expected int, next store.BeneficiaryRecord) error {
	h.mu.Lock()
	hook := h.beforeReplace
	h.beforeReplace = nil
	h.mu.Unlock()
	if hook != nil {
		hook()
	}
	return h.BeneficiaryStore.ReplaceBeneficiary(ctx, payer, id, expected, next)
}

func (h *hookBeneficiaries) DeleteBeneficiary(ctx context.Context, payer, id string, expected int) error {
	h.mu.Lock()
	hook := h.beforeDelete
	h.beforeDelete = nil
	h.mu.Unlock()
	if hook != nil {
		hook()
	}
	return h.BeneficiaryStore.DeleteBeneficiary(ctx, payer, id, expected)
}

func (h *hookBeneficiaries) GetBeneficiary(ctx context.Context, payer, id string) (store.BeneficiaryRecord, error) {
	h.mu.Lock()
	fail := h.getErr
	h.mu.Unlock()
	if fail != nil {
		return store.BeneficiaryRecord{}, fail
	}
	return h.BeneficiaryStore.GetBeneficiary(ctx, payer, id)
}

func (h *hookBeneficiaries) ListBeneficiaries(ctx context.Context, payer string) ([]store.BeneficiaryRecord, error) {
	h.mu.Lock()
	fail := h.listErr
	h.mu.Unlock()
	if fail != nil {
		return nil, fail
	}
	return h.BeneficiaryStore.ListBeneficiaries(ctx, payer)
}

// benEnv is the real handler with the history and the saved recipients on.
type benEnv struct {
	*testEnv
	hook *hookBeneficiaries
}

// newBenEnv is newHistoryEnv with the beneficiary store switched on too: the one
// MemoryStore that the counting vault store wraps is also the history store and,
// through the hook wrapper, the recipient store.
func newBenEnv(demo bool) *benEnv {
	clock := newTestClock()
	mem := store.NewMemoryStoreWithClock(clock.Now)
	cs := &countingStore{VaultStore: mem}
	logs := &logBuffer{}
	hook := &hookBeneficiaries{BeneficiaryStore: mem}
	cfg := Config{
		StorageDriver: "memory",
		AllowedOrigin: harnessOrigin,
		Port:          "8080",
		DemoMode:      demo,
		HMACKey:       []byte(harnessKey),
	}
	deps := Deps{Store: cs, History: mem, Beneficiaries: hook, Clock: clock.Now, Logger: log.New(logs, "", 0)}
	handler, srv := assemble(cfg, deps)
	return &benEnv{
		testEnv: &testEnv{handler: handler, server: srv, cfg: cfg, clock: clock, mem: mem, cs: cs, logs: logs},
		hook:    hook,
	}
}

// view decodes a recipient View from a reply.
func benView(tb rapid.TB, r reply) beneficiary.View {
	tb.Helper()
	var v beneficiary.View
	r.json(tb, &v)
	return v
}

// masked returns an account-format masked identifier that differs for each n.
func benMasked(n int) string {
	digits := strconv.Itoa(n % 10000)
	return "XXXX-XXXX-" + strings.Repeat("0", 4-len(digits)) + digits
}

// add saves a recipient through the API and returns its View.
func (e *benEnv) add(tb rapid.TB, label, identifier string, extra map[string]any) beneficiary.View {
	tb.Helper()
	body := map[string]any{"label": label, "identifier_masked": identifier}
	for k, v := range extra {
		body[k] = v
	}
	res := e.do(tb, http.MethodPost, pathBeneficiaries, body)
	if res.status != http.StatusCreated {
		tb.Fatalf("add %v = %d %s, want 201", body, res.status, res.body)
	}
	return benView(tb, res)
}

// passCheck passes the three questions for the recipient.
func (e *benEnv) passCheck(tb rapid.TB, id string) {
	tb.Helper()
	res := e.do(tb, http.MethodPost, pathBeneficiaries+"/"+id+"/verification", passingAnswers())
	if res.status != http.StatusOK {
		tb.Fatalf("verification = %d %s, want 200", res.status, res.body)
	}
}

func passingAnswers() map[string]any {
	return map[string]any{"answers": map[string]any{"coercion": "NO", "acquaintance": "YES", "secrecy": "NO"}}
}

func failingAnswers() map[string]any {
	return map[string]any{"answers": map[string]any{"coercion": "YES", "acquaintance": "YES", "secrecy": "NO"}}
}

// errorFields decodes the code, message and field of an error reply.
func errorFields(tb rapid.TB, r reply) (code, message, field string) {
	tb.Helper()
	var body struct {
		Error struct {
			Code    string `json:"code"`
			Message string `json:"message"`
			Field   string `json:"field"`
		} `json:"error"`
	}
	r.json(tb, &body)
	return body.Error.Code, body.Error.Message, body.Error.Field
}

// keysOf returns the sorted top-level keys of a reply body.
func keysOf(tb rapid.TB, r reply) []string {
	tb.Helper()
	var members map[string]json.RawMessage
	r.json(tb, &members)
	keys := make([]string, 0, len(members))
	for k := range members {
		keys = append(keys, k)
	}
	sort.Strings(keys)
	return keys
}

// rawBody sends a body given as text.
func (e *benEnv) raw(method, target, body string) reply {
	return e.send(method, target, []byte(body), nil)
}

// jsonText encodes v as JSON text.
func jsonText(tb rapid.TB, v any) string {
	tb.Helper()
	b, err := json.Marshal(v)
	if err != nil {
		tb.Fatalf("marshal: %v", err)
	}
	return string(b)
}

// contextBackground is context.Background, named so the helpers above read short.
func contextBackground() context.Context { return context.Background() }
