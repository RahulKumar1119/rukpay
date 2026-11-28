/**
 * The state of the saved recipients screen as a pure reducer. It holds what the
 * server last sent and the notes, open controls and unreachable notice around it.
 *
 * Nothing here has a timer. A note stays until the person presses a button of
 * its row or the row leaves the list (Requirements 21.7, 21.9 and 21.16).
 */
import type { BeneficiaryView, HistoryEntry } from "./api";

export type RowNote = { kind: "not_ready" | "not_passed" | "pressure" | "error"; text: string };
export type FormNote = { kind: "error" | "mask"; text: string };

export interface BeneficiaryState {
  status: "loading" | "ready";
  /** In the order the server sent them. */
  items: BeneficiaryView[];
  rowNotes: Record<string, RowNote>;
  formNote: FormNote | null;
  unreachable: { retry: () => void } | null;
  openHistory: Record<string, HistoryEntry[]>;
  renaming: string | null;
  confirmingRemove: string | null;
  verifying: string | null;
}

export const initialBeneficiaryState: BeneficiaryState = {
  status: "loading",
  items: [],
  rowNotes: {},
  formNote: null,
  unreachable: null,
  openHistory: {},
  renaming: null,
  confirmingRemove: null,
  verifying: null,
};

export type BeneficiaryAction =
  | { type: "LOADED"; items: BeneficiaryView[] }
  | { type: "UPSERT"; view: BeneficiaryView }
  | { type: "REMOVED"; id: string }
  /** A button of the row was pressed. Clears its note and closes its confirm and rename controls. */
  | { type: "ROW_PRESS"; id: string }
  | { type: "ROW_NOTE"; id: string; note: RowNote }
  | { type: "FORM_NOTE"; note: FormNote | null }
  | { type: "UNREACHABLE"; retry: () => void }
  | { type: "REACHABLE" }
  | { type: "CONFIRM_REMOVE"; id: string }
  | { type: "CANCEL_REMOVE" }
  | { type: "START_RENAME"; id: string }
  | { type: "END_RENAME" }
  | { type: "SHOW_HISTORY"; id: string; entries: HistoryEntry[] }
  | { type: "HIDE_HISTORY"; id: string }
  | { type: "OPEN_VERIFY"; id: string }
  | { type: "CLOSE_VERIFY" };

/** A copy of `record` without the key `id`. */
function without<T>(record: Record<string, T>, id: string): Record<string, T> {
  if (!Object.prototype.hasOwnProperty.call(record, id)) return record;
  const next: Record<string, T> = {};
  for (const key of Object.keys(record)) if (key !== id) next[key] = record[key] as T;
  return next;
}

/** Keeps only the keys of `record` that name a row still in the list. */
function onlyIn<T>(record: Record<string, T>, ids: ReadonlySet<string>): Record<string, T> {
  const next: Record<string, T> = {};
  for (const key of Object.keys(record)) if (ids.has(key)) next[key] = record[key] as T;
  return next;
}

/** The view without the history list, which the screen keeps apart in `openHistory`. */
function plain(view: BeneficiaryView): BeneficiaryView {
  if (view.history === undefined) return view;
  const { history: _history, ...rest } = view;
  void _history;
  return rest;
}

export function beneficiaryReducer(s: BeneficiaryState, a: BeneficiaryAction): BeneficiaryState {
  switch (a.type) {
    case "LOADED": {
      const items = a.items.map(plain);
      const ids = new Set(items.map((item) => item.beneficiary_id));
      return {
        ...s,
        status: "ready",
        items,
        rowNotes: onlyIn(s.rowNotes, ids),
        openHistory: onlyIn(s.openHistory, ids),
        renaming: s.renaming !== null && ids.has(s.renaming) ? s.renaming : null,
        confirmingRemove: s.confirmingRemove !== null && ids.has(s.confirmingRemove) ? s.confirmingRemove : null,
        verifying: s.verifying !== null && ids.has(s.verifying) ? s.verifying : null,
      };
    }
    case "UPSERT": {
      const view = plain(a.view);
      const at = s.items.findIndex((item) => item.beneficiary_id === view.beneficiary_id);
      const items = at < 0 ? [...s.items, view] : s.items.map((item, i) => (i === at ? view : item));
      return { ...s, items };
    }
    case "REMOVED":
      return {
        ...s,
        items: s.items.filter((item) => item.beneficiary_id !== a.id),
        rowNotes: without(s.rowNotes, a.id),
        openHistory: without(s.openHistory, a.id),
        renaming: s.renaming === a.id ? null : s.renaming,
        confirmingRemove: s.confirmingRemove === a.id ? null : s.confirmingRemove,
        verifying: s.verifying === a.id ? null : s.verifying,
      };
    case "ROW_PRESS":
      return {
        ...s,
        rowNotes: without(s.rowNotes, a.id),
        renaming: s.renaming === a.id ? null : s.renaming,
        confirmingRemove: s.confirmingRemove === a.id ? null : s.confirmingRemove,
      };
    case "ROW_NOTE":
      // A note for a row that is not in the list would never be shown or cleared.
      if (!s.items.some((item) => item.beneficiary_id === a.id)) return s;
      return { ...s, rowNotes: { ...s.rowNotes, [a.id]: a.note } };
    case "FORM_NOTE":
      return { ...s, formNote: a.note };
    case "UNREACHABLE":
      return { ...s, unreachable: { retry: a.retry } };
    case "REACHABLE":
      return s.unreachable === null ? s : { ...s, unreachable: null };
    case "CONFIRM_REMOVE":
      return { ...s, confirmingRemove: a.id };
    case "CANCEL_REMOVE":
      return s.confirmingRemove === null ? s : { ...s, confirmingRemove: null };
    case "START_RENAME":
      return { ...s, renaming: a.id };
    case "END_RENAME":
      return s.renaming === null ? s : { ...s, renaming: null };
    case "SHOW_HISTORY":
      return { ...s, openHistory: { ...s.openHistory, [a.id]: a.entries } };
    case "HIDE_HISTORY":
      return { ...s, openHistory: without(s.openHistory, a.id) };
    case "OPEN_VERIFY":
      return { ...s, verifying: a.id };
    case "CLOSE_VERIFY":
      return s.verifying === null ? s : { ...s, verifying: null };
  }
}
