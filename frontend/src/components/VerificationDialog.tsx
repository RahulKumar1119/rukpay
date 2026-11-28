import { ArrowLeft, ShieldCheck } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import type { Answer, VerificationAnswers } from "../lib/api";
import { COPY, verificationProgress } from "../lib/copy";
import { UnreachableNotice } from "./UnreachableNotice";
import { BUTTON_QUIET } from "./ui";
import { useFocusTrap } from "./useFocusTrap";

export interface VerificationDialogProps {
  /** Sends the three answers. The returned promise settles when the request is done. */
  onSubmit(answers: VerificationAnswers): Promise<void>;
  /** The server could not be reached. The dialog keeps the answers and offers a retry. */
  unreachable: boolean;
  onRetry(): void;
}

/** The answer each question records, in the order the questions are asked. */
const KEYS = ["coercion", "acquaintance", "secrecy"] as const;

/**
 * Three calm questions about a new recipient, one at a time, on the warm amber
 * surface. Focus goes in, stays in, and returns to the button that opened it.
 *
 * "Yes" is recorded as `YES` and "No" as `NO` for every question, the second
 * included, because for that one `YES` is the answer that can pass. There is no
 * timer, and going back keeps the answers already given.
 */
export function VerificationDialog({ onSubmit, unreachable, onRetry }: VerificationDialogProps) {
  const titleId = useId();
  const questionId = useId();
  const [step, setStep] = useState(0);
  const [answers, setAnswers] = useState<(Answer | undefined)[]>([]);
  const [sending, setSending] = useState(false);
  const dialogRef = useRef<HTMLDivElement>(null);
  const yesRef = useRef<HTMLButtonElement>(null);
  const onKeyDown = useFocusTrap(dialogRef);

  useEffect(() => {
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    return () => {
      if (previous?.isConnected) previous.focus();
    };
  }, []);

  // Focus goes to the first answer button on each new question, including after Back.
  useEffect(() => {
    if (!unreachable && !sending) yesRef.current?.focus();
    else dialogRef.current?.focus();
  }, [step, unreachable, sending]);

  async function answer(value: Answer): Promise<void> {
    if (sending) return;
    const next = [...answers];
    next[step] = value;
    setAnswers(next);
    if (step < KEYS.length - 1) {
      setStep(step + 1);
      return;
    }
    const [coercion, acquaintance, secrecy] = next;
    if (!coercion || !acquaintance || !secrecy) return;
    setSending(true);
    try {
      await onSubmit({ coercion, acquaintance, secrecy });
    } finally {
      setSending(false);
    }
  }

  const { verification: text } = COPY;
  return (
    <div
      ref={dialogRef}
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      tabIndex={-1}
      onKeyDown={onKeyDown}
      className="absolute inset-0 z-10 flex flex-col gap-4 overflow-y-auto bg-amber-surface p-5 text-amber-text"
    >
      <div className="flex items-center gap-3">
        <ShieldCheck aria-hidden="true" className="h-8 w-8 shrink-0 text-amber-ink" />
        <h3 id={titleId} className="text-2xl font-bold">
          {text.title}
        </h3>
      </div>
      <p className="text-lg">{text.intro}</p>
      {unreachable ? (
        <UnreachableNotice onRetry={onRetry} />
      ) : sending ? (
        <p role="status" className="text-xl font-semibold">
          {text.sending}
        </p>
      ) : (
        <>
          <p className="text-lg font-semibold">{verificationProgress(step + 1)}</p>
          <p id={questionId} className="text-xl font-semibold leading-snug">
            {text.questions[step]}
          </p>
          <div className="flex gap-3">
            <button
              ref={yesRef}
              type="button"
              aria-describedby={questionId}
              onClick={() => void answer("YES")}
              className={`${BUTTON_QUIET} flex-1`}
            >
              {text.yes}
            </button>
            <button type="button" aria-describedby={questionId} onClick={() => void answer("NO")} className={`${BUTTON_QUIET} flex-1`}>
              {text.no}
            </button>
          </div>
          <button type="button" disabled={step === 0} onClick={() => setStep(step - 1)} className={`${BUTTON_QUIET} self-start`}>
            <ArrowLeft aria-hidden="true" className="h-5 w-5" />
            {text.back}
          </button>
        </>
      )}
    </div>
  );
}
