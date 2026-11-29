/**
 * The pure text rules of the saved recipients screen: which mask goes with which
 * kind of identifier, how old a recipient is in words, and one plain sentence for
 * each risk indicator and each history entry.
 *
 * Every word comes from `COPY`. Nothing here reads a clock, the network or
 * storage. The screen shows what the server sent and makes no trust decision
 * of its own (Requirements 19.8 and 21.1).
 */
import type { BeneficiaryView, HistoryEntry, HistoryKind, RiskIndicator } from "./api";
import { addedText, agoText, COPY } from "./copy";
import { formatRupees } from "./format";
import { maskAccount, maskPhone, maskUpi } from "./privacyMasker";

/** The three things a person can have for a recipient. Account is first. */
export type IdentifierKind = "account" | "upi" | "phone";
export const IDENTIFIER_KINDS: readonly IdentifierKind[] = ["account", "upi", "phone"];

/** The masking function for a kind. It returns `[REDACTED]` for text that cannot be masked. */
export function maskerFor(kind: IdentifierKind): (raw: string) => string {
  switch (kind) {
    case "account":
      return maskAccount;
    case "upi":
      return maskUpi;
    case "phone":
      return maskPhone;
  }
}

/** How long ago a recipient was added: "2 hours ago" under 48 hours, whole days from 48. */
export function ageText(hours: number): string {
  return agoText(hours);
}

export { addedText };

/** The plain words for trust: never the code the server sends. */
export function trustText(view: BeneficiaryView): string {
  return view.trust_level === "TRUSTED" ? COPY.beneficiary.trustTrusted : COPY.beneficiary.trustNew;
}

/** The plain words for care: never the code the server sends. */
export function careText(view: BeneficiaryView): string {
  return view.protection_level === "EXTRA_CARE" ? COPY.beneficiary.careExtra : COPY.beneficiary.careStandard;
}

/** One plain sentence for a risk indicator. `ADDED_RECENTLY` states the age in whole hours. */
export function indicatorText(code: RiskIndicator, ageHours: number): string {
  const b = COPY.beneficiary;
  switch (code) {
    case "ADDED_RECENTLY":
      return addedText(ageHours);
    case "ADDED_UNDER_PRESSURE":
      return b.indicatorUnderPressure;
    case "NOT_VERIFIED":
      return b.indicatorNotVerified;
    case "WAITING_PERIOD":
      return b.indicatorWaiting;
    case "FIRST_PAYMENT_LARGE":
      return b.indicatorFirstPaymentLarge;
    case "EXTRA_CARE_ON":
      return b.indicatorExtraCare;
  }
}

/** The sentences for a view, one for each indicator, in the order the server sent them. */
export function indicatorSentences(view: BeneficiaryView): string[] {
  return view.indicators.map((code) => indicatorText(code, view.age_hours));
}

const HISTORY_WORDS: Record<HistoryKind, string> = {
  get ADDED() { return COPY.beneficiary.historyAdded; },
  get VERIFIED() { return COPY.beneficiary.historyVerified; },
  get VERIFICATION_NOT_PASSED() { return COPY.beneficiary.historyNotPassed; },
  get TRUSTED() { return COPY.beneficiary.historyTrusted; },
  get TRUST_REMOVED() { return COPY.beneficiary.historyTrustRemoved; },
  get PROTECTION_RAISED() { return COPY.beneficiary.historyRaised; },
  get PROTECTION_LOWERED() { return COPY.beneficiary.historyLowered; },
  get RENAMED() { return COPY.beneficiary.historyRenamed; },
  get PAYMENT() { return COPY.beneficiary.historyPayment; },
};

/**
 * One history entry as a plain sentence: its words, the amount for a payment,
 * and how long ago it happened. `now` is in epoch seconds, like `entry.at`.
 */
export function historyText(entry: HistoryEntry, now: number): string {
  const hours = Math.floor((now - entry.at) / 3600);
  const parts: string[] = [HISTORY_WORDS[entry.kind]];
  if (entry.kind === "PAYMENT" && entry.amount_inr !== undefined) parts.push(formatRupees(entry.amount_inr));
  parts.push(agoText(hours));
  return parts.join(", ");
}
