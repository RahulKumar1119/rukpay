/**
 * Fixtures for the tests of the saved recipients screen: Beneficiary Views in
 * every shape the server sends, and the helpers that open the screen against the
 * stubbed `fetch`. Test only.
 */
import { act } from "@testing-library/react";
import { API_BASE, type BeneficiaryView, type HistoryEntry, type RiskIndicator } from "../lib/api";
import { COPY } from "../lib/copy";
import { renderApp, userPhone } from "./appHarness";

export const BENEFICIARIES_URL = `${API_BASE}/api/v1/beneficiaries`;
export const oneUrl = (id: string) => `${BENEFICIARIES_URL}/${encodeURIComponent(id)}`;
export const verifyUrl = (id: string) => `${oneUrl(id)}/verification`;

export const ALL_INDICATORS: RiskIndicator[] = [
  "ADDED_RECENTLY",
  "ADDED_UNDER_PRESSURE",
  "NOT_VERIFIED",
  "WAITING_PERIOD",
  "FIRST_PAYMENT_LARGE",
  "EXTRA_CARE_ON",
];

/** The plain sentences of the six indicators for an age of 2 hours, in the order of `ALL_INDICATORS`. */
export const ALL_INDICATOR_SENTENCES = [
  "Added 2 hours ago",
  "It was added in a hurry, or the checks were not passed.",
  "It has not been checked yet.",
  "RukPay is still waiting before it can be trusted.",
  "The first payment was large.",
  "Extra care is on.",
];

let counter = 0;
/** A saved recipient as the server shows it. Each call without an `id` gets a new one. */
export function makeBeneficiary(overrides: Partial<BeneficiaryView> = {}): BeneficiaryView {
  counter += 1;
  const id = overrides.beneficiary_id ?? counter.toString(16).padStart(32, "0");
  return {
    beneficiary_id: id,
    label: "Aunt",
    identifier_masked: "XXXX-XXXX-9001",
    added_at: 1_700_000_000,
    age_hours: 96,
    trust_level: "NEW",
    protection_level: "STANDARD",
    pressure_flag: false,
    trust_eligible_at: 1_700_259_200,
    indicators: [],
    ...overrides,
  };
}

export const aunt = () => makeBeneficiary({ label: "Aunt", identifier_masked: "XXXX-XXXX-9001" });
export const shop = () => makeBeneficiary({ label: "Corner shop", identifier_masked: "s***@okaxis", age_hours: 30, trust_level: "TRUSTED" });

/** The error body of a refused request. */
export const refusal = (code: string, message: string, beneficiary?: BeneficiaryView) => ({
  error: { code, message },
  ...(beneficiary ? { beneficiary } : {}),
});

/** Renders the App and opens the saved recipients screen, with the list the server sends. */
export async function openManager(list: BeneficiaryView[] = []) {
  const harness = renderApp();
  harness.fetchStub.respond(200, list);
  await harness.user.click(userPhone().getByRole("button", { name: COPY.phoneNav.saved }));
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  return harness;
}

export const callsTo = <T extends { url: string; method: string }>(calls: T[], url: string, method?: string): T[] =>
  calls.filter((call) => call.url === url && (method === undefined || call.method === method));

export function historyEntries(now: number): HistoryEntry[] {
  return [
    { at: now - 3600 * 2, kind: "PAYMENT", amount_inr: 18000 },
    { at: now - 3600 * 50, kind: "VERIFIED" },
    { at: now - 3600 * 100, kind: "ADDED" },
  ];
}
