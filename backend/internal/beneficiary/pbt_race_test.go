package beneficiary

import (
	"context"
	"errors"
	"strconv"
	"sync"
	"sync/atomic"
	"testing"

	"pgregory.net/rapid"

	"github.com/RahulKumar1119/rukpay/backend/internal/store"
)

// gatedStore holds back the first n reads of a record until all n callers have
// made one, so that every caller reads the same version before any of them
// writes. Later reads, such as the one after a lost race, pass straight through.
type gatedStore struct {
	store.BeneficiaryStore
	n       int64
	reads   atomic.Int64
	release chan struct{}
	once    sync.Once
}

func newGatedStore(inner store.BeneficiaryStore, n int) *gatedStore {
	return &gatedStore{BeneficiaryStore: inner, n: int64(n), release: make(chan struct{})}
}

func (g *gatedStore) GetBeneficiary(ctx context.Context, payer, id string) (store.BeneficiaryRecord, error) {
	rec, err := g.BeneficiaryStore.GetBeneficiary(ctx, payer, id)
	if n := g.reads.Add(1); n <= g.n {
		if n == g.n {
			g.once.Do(func() { close(g.release) })
		}
		<-g.release
	}
	return rec, err
}

// raceOp is one request of a race.
type raceOp struct {
	name   string
	run    func(*Service, string) error
	remove bool
	// check reports whether the stored record shows this request's own change.
	check func(store.BeneficiaryRecord) bool
}

func raceOps(n int) []raceOp {
	extra := store.ProtectionExtraCare
	return []raceOp{
		{
			name: "rename",
			run: func(s *Service, id string) error {
				label := "Name" + strconv.Itoa(n)
				_, err := s.Patch(context.Background(), id, PatchRequest{Label: &label})
				return err
			},
			check: func(r store.BeneficiaryRecord) bool { return r.Label == "Name"+strconv.Itoa(n) },
		},
		{
			name: "keep extra care",
			run: func(s *Service, id string) error {
				_, err := s.Patch(context.Background(), id, PatchRequest{Protection: &extra})
				return err
			},
			check: func(r store.BeneficiaryRecord) bool { return r.Protection == store.ProtectionExtraCare },
		},
		{
			name: "pass a check",
			run: func(s *Service, id string) error {
				_, err := s.Verify(context.Background(), id, Answers{Coercion: AnswerNo, Acquaintance: AnswerYes, Secrecy: AnswerNo})
				return err
			},
			check: func(r store.BeneficiaryRecord) bool { return r.VerifiedAt != nil },
		},
		{
			name: "fail a check",
			run: func(s *Service, id string) error {
				_, err := s.Verify(context.Background(), id, Answers{Coercion: AnswerYes, Acquaintance: AnswerYes, Secrecy: AnswerNo})
				return err
			},
			check: func(r store.BeneficiaryRecord) bool { return r.PressureFlag },
		},
		{
			name:   "remove",
			remove: true,
			run:    func(s *Service, id string) error { return s.Remove(context.Background(), id) },
		},
	}
}

// Feature: risk-intelligence, Property 27: Racing writers produce one winner
//
// Twenty or more requests (rename, extra care, a passed or failed check, a
// delete) that all read one version of a record before any writes: exactly one
// applies. Every other request gets a conflict that carries the current record,
// or not found when the winner was a delete. The record shows the winner's change
// and one version more, and no loser's.
//
// **Validates: Requirements 15.10, 20.9, 27.10**
func TestRacingWritersProduceOneWinner(t *testing.T) {
	rapid.Check(t, func(rt *rapid.T) {
		n := rapid.IntRange(20, 32).Draw(rt, "writers")
		e := newEnv()
		gate := newGatedStore(e.mem, n)
		svc := New(gate, store.PayerKey, e.clock.Now)
		id := e.add(rt, 11, false)
		before := e.record(rt, id)

		ops := raceOps(0)
		picks := make([]raceOp, n)
		for i := range picks {
			picks[i] = raceOps(i)[rapid.IntRange(0, len(ops)-1).Draw(rt, "op"+strconv.Itoa(i))]
		}

		errs := make([]error, n)
		var wg sync.WaitGroup
		for i := 0; i < n; i++ {
			wg.Add(1)
			go func(i int) {
				defer wg.Done()
				errs[i] = picks[i].run(svc, id)
			}(i)
		}
		wg.Wait()

		winner := -1
		for i, err := range errs {
			if err == nil {
				if winner >= 0 {
					rt.Fatalf("two requests won: %d (%s) and %d (%s)", winner, picks[winner].name, i, picks[i].name)
				}
				winner = i
			}
		}
		if winner < 0 {
			rt.Fatalf("no request won; errors: %v", errs)
		}
		after, getErr := e.mem.GetBeneficiary(context.Background(), store.PayerKey, id)

		for i, err := range errs {
			if i == winner {
				continue
			}
			var conflict *ConflictError
			switch {
			case picks[winner].remove:
				if !errors.Is(err, store.ErrNotFound) {
					rt.Fatalf("loser %d (%s) got %v after a delete, want not found", i, picks[i].name, err)
				}
			default:
				if !errors.As(err, &conflict) {
					rt.Fatalf("loser %d (%s) got %v, want a conflict", i, picks[i].name, err)
				}
				if conflict.Current.ID != id || conflict.Current.History != nil {
					rt.Fatalf("the conflict view is wrong: %+v", conflict.Current)
				}
			}
		}

		if picks[winner].remove {
			if !errors.Is(getErr, store.ErrNotFound) {
				rt.Fatalf("the record is still stored after a winning delete: %v", getErr)
			}
			return
		}
		if getErr != nil {
			rt.Fatalf("Get after the race: %v", getErr)
		}
		if after.Version != before.Version+1 {
			rt.Fatalf("version = %d, want %d: exactly one write", after.Version, before.Version+1)
		}
		if !picks[winner].check(after) {
			rt.Fatalf("the record does not show the winner's change (%s): %+v", picks[winner].name, after)
		}
		if err := Check(after); err != nil {
			rt.Fatalf("invariant broken after the race: %v", err)
		}
		// One request wrote, so at most three entries (a failed check can add three) were appended.
		if added := len(after.History) - len(before.History); added < 0 || added > 3 {
			rt.Fatalf("the race appended %d entries", added)
		}
	})
}
