import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { PBT_RUNS } from "../test/pbt";
import type { BeneficiaryView } from "./api";
import {
  beneficiaryReducer,
  initialBeneficiaryState,
  type BeneficiaryAction,
  type BeneficiaryState,
  type RowNote,
} from "./beneficiaryReducer";

const IDS = ["a", "b", "c"] as const;
const view = (id: string): BeneficiaryView => ({
  beneficiary_id: id,
  label: id,
  identifier_masked: "XXXX-XXXX-0000",
  added_at: 0,
  age_hours: 0,
  trust_level: "NEW",
  protection_level: "STANDARD",
  pressure_flag: false,
  trust_eligible_at: 0,
  indicators: [],
});

const id = fc.constantFrom(...IDS);
const note: fc.Arbitrary<RowNote> = fc.record({
  kind: fc.constantFrom("not_ready" as const, "not_passed" as const, "pressure" as const, "error" as const),
  text: fc.string({ minLength: 1, maxLength: 20 }),
});
const action: fc.Arbitrary<BeneficiaryAction> = fc.oneof(
  fc.subarray([...IDS]).map((ids) => ({ type: "LOADED" as const, items: ids.map(view) })),
  id.map((i) => ({ type: "UPSERT" as const, view: view(i) })),
  id.map((i) => ({ type: "REMOVED" as const, id: i })),
  id.map((i) => ({ type: "ROW_PRESS" as const, id: i })),
  fc.tuple(id, note).map(([i, n]) => ({ type: "ROW_NOTE" as const, id: i, note: n })),
  fc.constant({ type: "FORM_NOTE" as const, note: { kind: "error" as const, text: "form" } }),
  fc.constant({ type: "FORM_NOTE" as const, note: null }),
  fc.constant({ type: "UNREACHABLE" as const, retry: () => undefined }),
  fc.constant({ type: "REACHABLE" as const }),
  id.map((i) => ({ type: "CONFIRM_REMOVE" as const, id: i })),
  fc.constant({ type: "CANCEL_REMOVE" as const }),
  id.map((i) => ({ type: "START_RENAME" as const, id: i })),
  fc.constant({ type: "END_RENAME" as const }),
  id.map((i) => ({ type: "SHOW_HISTORY" as const, id: i, entries: [] })),
  id.map((i) => ({ type: "HIDE_HISTORY" as const, id: i })),
  id.map((i) => ({ type: "OPEN_VERIFY" as const, id: i })),
  fc.constant({ type: "CLOSE_VERIFY" as const }),
);

interface Model {
  rows: Set<string>;
  notes: Map<string, RowNote>;
}

/** A model of the rule, written from the requirements: which note each row should hold after each action. */
function step(model: Model, a: BeneficiaryAction): void {
  switch (a.type) {
    case "LOADED": {
      const ids = new Set(a.items.map((v) => v.beneficiary_id));
      model.rows = ids;
      for (const key of [...model.notes.keys()]) if (!ids.has(key)) model.notes.delete(key);
      return;
    }
    case "UPSERT":
      model.rows.add(a.view.beneficiary_id);
      return;
    case "REMOVED":
      model.rows.delete(a.id);
      model.notes.delete(a.id);
      return;
    case "ROW_PRESS":
      model.notes.delete(a.id);
      return;
    case "ROW_NOTE":
      if (model.rows.has(a.id)) model.notes.set(a.id, a.note);
      return;
    default:
      return;
  }
}

/** A state as text, with the retry function standing for itself. */
const show = (s: BeneficiaryState): string => JSON.stringify({ ...s, unreachable: s.unreachable ? "set" : null });

/**
 * Property 35: a note beside a recipient stays until a button of that row is
 * pressed or the row leaves the list. No other action removes it, and there is
 * no timer to do it.
 */
describe("Property 35: manager notes stay until the person acts", () => {
  it("matches the model after every run of actions", () => {
    fc.assert(
      fc.property(fc.array(action, { maxLength: 40 }), (actions) => {
        let state: BeneficiaryState = initialBeneficiaryState;
        const model: Model = { rows: new Set(), notes: new Map() };
        for (const a of actions) {
          state = beneficiaryReducer(state, a);
          step(model, a);
          expect(Object.keys(state.rowNotes).sort()).toEqual([...model.notes.keys()].sort());
          for (const [key, value] of model.notes) expect(state.rowNotes[key]).toEqual(value);
          // No note belongs to a row that is not in the list.
          const ids = new Set(state.items.map((v) => v.beneficiary_id));
          for (const key of Object.keys(state.rowNotes)) expect(ids.has(key)).toBe(true);
        }
      }),
      { numRuns: PBT_RUNS },
    );
  });

  it("keeps a note through any action that is not a press of its row, its removal or a new list", () => {
    fc.assert(
      fc.property(id, note, action, (target, n, a) => {
        fc.pre(!(a.type === "ROW_PRESS" && a.id === target));
        fc.pre(!(a.type === "REMOVED" && a.id === target));
        fc.pre(a.type !== "LOADED");
        fc.pre(!(a.type === "ROW_NOTE" && a.id === target));
        let state = beneficiaryReducer(initialBeneficiaryState, { type: "UPSERT", view: view(target) });
        state = beneficiaryReducer(state, { type: "ROW_NOTE", id: target, note: n });
        state = beneficiaryReducer(state, a);
        expect(state.rowNotes[target]).toEqual(n);
      }),
      { numRuns: PBT_RUNS },
    );
  });

  it("is a pure function: the same state and action give an equal state and leave the input alone", () => {
    fc.assert(
      fc.property(fc.array(action, { maxLength: 15 }), action, (actions, last) => {
        const state = actions.reduce(beneficiaryReducer, initialBeneficiaryState);
        const before = show(state);
        expect(show(beneficiaryReducer(state, last))).toBe(show(beneficiaryReducer(state, last)));
        expect(show(state)).toBe(before);
      }),
      { numRuns: PBT_RUNS },
    );
  });

  it("starts with an empty list that is still loading", () => {
    expect(initialBeneficiaryState.items).toEqual([]);
    expect(initialBeneficiaryState.status).toBe("loading");
  });
});
