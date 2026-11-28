/**
 * Loads the payer's saved recipients once, when the custom payment screen is
 * shown, for the second group of its recipient chooser (Requirement 6.2).
 *
 * The request is cancelled when the screen goes away. A failure of any kind
 * ends as `failed` with no detail: the screen says in calm words that saved
 * recipients cannot be shown right now, and never shows a status code or the
 * server's own text (Requirement 6.6). At most 50 recipients are kept.
 */
import { useEffect, useState } from "react";
import { isAbortError, listBeneficiaries, type BeneficiaryView } from "./api";

export type SavedRecipientsState =
  | { status: "loading"; recipients: readonly BeneficiaryView[] }
  | { status: "ready"; recipients: readonly BeneficiaryView[] }
  | { status: "empty"; recipients: readonly BeneficiaryView[] }
  | { status: "failed"; recipients: readonly BeneficiaryView[] };

const NONE: readonly BeneficiaryView[] = [];
const MOST = 50;

export function useSavedRecipients(): SavedRecipientsState {
  const [state, setState] = useState<SavedRecipientsState>({ status: "loading", recipients: NONE });
  useEffect(() => {
    const controller = new AbortController();
    listBeneficiaries(controller.signal).then(
      (list) => {
        if (controller.signal.aborted) return;
        const recipients = Array.isArray(list) ? list.slice(0, MOST) : NONE;
        setState({ status: recipients.length === 0 ? "empty" : "ready", recipients });
      },
      (err: unknown) => {
        if (controller.signal.aborted || isAbortError(err)) return;
        setState({ status: "failed", recipients: NONE });
      },
    );
    return () => controller.abort();
  }, []);
  return state;
}
