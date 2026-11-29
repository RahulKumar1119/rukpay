/**
 * Binds the saved recipients reducer to the six calls of the API client.
 *
 * Each command that can fail keeps its own retry as a closure in the state, so
 * the retry button repeats the same request with the same values. For an add the
 * closure holds the body that was already masked, so no raw identifier is needed
 * or kept (Requirement 21.13). The hook aborts what is still in flight when the
 * screen goes away, and it uses no clock, no timer, no console and no storage.
 */
import { useEffect, useReducer, useRef } from "react";
import {
  addBeneficiary,
  ApiError,
  deleteBeneficiary,
  getBeneficiary,
  isAbortError,
  listBeneficiaries,
  patchBeneficiary,
  verifyBeneficiary,
  type AddBeneficiaryRequest,
  type PatchBeneficiaryRequest,
  type VerificationAnswers,
} from "./api";
import { beneficiaryReducer, initialBeneficiaryState, type BeneficiaryState, type FormNote } from "./beneficiaryReducer";
import { COPY } from "./copy";

export interface BeneficiaryCommands {
  /** Asks the server for the list. */
  load(): void;
  /** Adds a recipient. `body` already holds the masked identifier. */
  add(body: AddBeneficiaryRequest): Promise<void>;
  patch(id: string, body: PatchBeneficiaryRequest): Promise<void>;
  remove(id: string): Promise<void>;
  /** Shows the history of one recipient, or hides it when it is already shown. */
  toggleHistory(id: string): Promise<void>;
  /** Sends the three answers. A network failure leaves the dialog open. */
  verify(id: string, answers: VerificationAnswers): Promise<void>;
  /** Sets or clears the message of the add form. */
  setFormNote(note: FormNote | null): void;
  /** Repeats the request that could not reach the server. */
  retry(): void;
  /** A button of the row was pressed: its note goes and its confirm and rename controls close. */
  press(id: string): void;
  confirmRemove(id: string): void;
  cancelRemove(): void;
  startRename(id: string): void;
  endRename(): void;
  openVerify(id: string): void;
  closeVerify(): void;
}

export interface BeneficiariesApi extends BeneficiaryCommands {
  state: BeneficiaryState;
}

/** The calm sentence for a failure that has no message of its own. Read when used, so it follows the language. */
const generic = (): string => COPY.unreachable.message;

export function useBeneficiaries(): BeneficiariesApi {
  const [state, dispatch] = useReducer(beneficiaryReducer, initialBeneficiaryState);
  const stateRef = useRef(state);
  stateRef.current = state;
  const inflight = useRef(new Set<AbortController>());
  const commandsRef = useRef<BeneficiaryCommands | null>(null);

  useEffect(() => {
    const controllers = inflight.current;
    return () => {
      for (const controller of controllers) controller.abort();
      controllers.clear();
    };
  }, []);

  if (commandsRef.current === null) {
    /** Runs one request. Returns the result, or `undefined` when the request was cancelled or could not be answered. */
    async function run<T>(
      op: (signal: AbortSignal) => Promise<T>,
      onApiError: (err: ApiError) => void,
      again: () => void,
    ): Promise<T | undefined> {
      const controller = new AbortController();
      inflight.current.add(controller);
      try {
        const result = await op(controller.signal);
        dispatch({ type: "REACHABLE" });
        return result;
      } catch (err) {
        if (controller.signal.aborted || isAbortError(err)) return undefined;
        if (err instanceof ApiError) {
          dispatch({ type: "REACHABLE" });
          onApiError(err);
        } else {
          dispatch({ type: "UNREACHABLE", retry: again });
        }
        return undefined;
      } finally {
        inflight.current.delete(controller);
      }
    }

    /** What an error beside a row does: a lost race shows the current row, and the message stays beside it. */
    const rowError = (id: string) => (err: ApiError) => {
      if (err.beneficiary !== undefined) dispatch({ type: "UPSERT", view: err.beneficiary });
      const kind = err.code === "not_ready" ? "not_ready" : "error";
      dispatch({ type: "ROW_NOTE", id, note: { kind, text: err.message || generic() } });
    };

    const commands: BeneficiaryCommands = {
      load() {
        void run(
          (signal) => listBeneficiaries(signal),
          (err) => dispatch({ type: "FORM_NOTE", note: { kind: "error", text: err.message || generic() } }),
          () => commands.load(),
        ).then((items) => {
          if (items !== undefined) dispatch({ type: "LOADED", items });
        });
      },
      async add(body) {
        dispatch({ type: "FORM_NOTE", note: null });
        const view = await run(
          (signal) => addBeneficiary(body, signal),
          (err) => dispatch({ type: "FORM_NOTE", note: { kind: "error", text: err.message || generic() } }),
          () => void commands.add(body),
        );
        if (view === undefined) return;
        dispatch({ type: "UPSERT", view });
        if (view.pressure_flag) {
          dispatch({ type: "ROW_NOTE", id: view.beneficiary_id, note: { kind: "pressure", text: COPY.beneficiary.pressureAdded } });
        }
      },
      async patch(id, body) {
        dispatch({ type: "ROW_PRESS", id });
        const view = await run(
          (signal) => patchBeneficiary(id, body, signal),
          rowError(id),
          () => void commands.patch(id, body),
        );
        if (view !== undefined) dispatch({ type: "UPSERT", view });
      },
      async remove(id) {
        dispatch({ type: "ROW_PRESS", id });
        const done = await run(
          (signal) => deleteBeneficiary(id, signal),
          rowError(id),
          () => void commands.remove(id),
        );
        if (done !== undefined) dispatch({ type: "REMOVED", id });
      },
      async toggleHistory(id) {
        dispatch({ type: "ROW_PRESS", id });
        if (stateRef.current.openHistory[id] !== undefined) {
          dispatch({ type: "HIDE_HISTORY", id });
          return;
        }
        const view = await run(
          (signal) => getBeneficiary(id, signal),
          rowError(id),
          () => void commands.toggleHistory(id),
        );
        if (view === undefined) return;
        dispatch({ type: "UPSERT", view });
        dispatch({ type: "SHOW_HISTORY", id, entries: view.history ?? [] });
      },
      async verify(id, answers) {
        const result = await run(
          (signal) => verifyBeneficiary(id, answers, signal),
          (err) => {
            dispatch({ type: "CLOSE_VERIFY" });
            rowError(id)(err);
          },
          () => void commands.verify(id, answers),
        );
        if (result === undefined) return;
        dispatch({ type: "UPSERT", view: result.beneficiary });
        dispatch({ type: "CLOSE_VERIFY" });
        if (result.outcome === "NOT_PASSED") {
          dispatch({ type: "ROW_NOTE", id, note: { kind: "not_passed", text: result.message ?? generic() } });
        }
      },
      retry() {
        stateRef.current.unreachable?.retry();
      },
      setFormNote: (note) => dispatch({ type: "FORM_NOTE", note }),
      press: (id) => dispatch({ type: "ROW_PRESS", id }),
      confirmRemove: (id) => dispatch({ type: "CONFIRM_REMOVE", id }),
      cancelRemove: () => dispatch({ type: "CANCEL_REMOVE" }),
      startRename: (id) => dispatch({ type: "START_RENAME", id }),
      endRename: () => dispatch({ type: "END_RENAME" }),
      openVerify: (id) => dispatch({ type: "OPEN_VERIFY", id }),
      closeVerify: () => dispatch({ type: "CLOSE_VERIFY" }),
    };
    commandsRef.current = commands;
  }
  return { state, ...commandsRef.current };
}
