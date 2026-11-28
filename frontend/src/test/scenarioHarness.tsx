/**
 * Helpers for the tests of the custom payment screen. They render the whole App
 * against the stubbed `fetch`, open the screen and give short names to its
 * parts. Test only.
 */
import { act } from "@testing-library/react";
import { API_BASE, type BeneficiaryView } from "../lib/api";
import { COPY } from "../lib/copy";
import { renderApp, userPhone } from "./appHarness";
import type { FetchStub } from "./stubs";

export const EVALUATE_URL = `${API_BASE}/api/v1/transactions/evaluate`;
export const BENEFICIARIES_URL = `${API_BASE}/api/v1/beneficiaries`;

const { scenario } = COPY;

/** A saved recipient as the server lists it. */
export function savedRecipient(overrides: Partial<BeneficiaryView> = {}): BeneficiaryView {
  return {
    beneficiary_id: "0123456789abcdef0123456789abcdef",
    label: "Aunt",
    identifier_masked: "XXXX-XXXX-9001",
    added_at: 1_700_000_000,
    age_hours: 96,
    trust_level: "NEW",
    protection_level: "NORMAL",
    pressure_flag: false,
    trust_eligible_at: 1_700_000_000,
    indicators: [],
    ...overrides,
  } as BeneficiaryView;
}

export type ListAnswer = BeneficiaryView[] | "fail";

/**
 * Renders the App and opens the custom payment screen. The list of saved
 * recipients is the first request the screen sends, so its answer is queued
 * first. Queue each later answer after this call returns.
 */
export async function openBuilder(list: ListAnswer = []) {
  const harness = renderApp();
  if (list === "fail") harness.fetchStub.respond(500, { error: { code: "internal", message: "Something broke." } });
  else harness.fetchStub.respond(200, list);
  await harness.user.click(userPhone().getByRole("button", { name: COPY.phoneNav.custom }));
  // Let the list request finish.
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  return harness;
}

export const evaluateCalls = (stub: FetchStub) => stub.calls.filter((call) => call.url === EVALUATE_URL);
export const listCalls = (stub: FetchStub) => stub.calls.filter((call) => call.url === BENEFICIARIES_URL);

export const amountField = () => userPhone().getByLabelText(scenario.amountLabel) as HTMLInputElement;
export const hoursField = () => userPhone().getByLabelText(scenario.hoursLabel) as HTMLInputElement;
export const retriesField = () => userPhone().getByLabelText(scenario.retriesLabel) as HTMLInputElement;
export const lateNightSwitch = () => userPhone().getByRole("switch", { name: scenario.lateNightLabel }) as HTMLInputElement;
export const unknownCallSwitch = () => userPhone().getByRole("switch", { name: scenario.unknownCallLabel }) as HTMLInputElement;
export const simulateButton = () => userPhone().getByRole("button", { name: scenario.simulate });
export const storyButton = (label: string) => userPhone().getByRole("button", { name: label });
export const radio = (name: RegExp | string) => userPhone().getByRole("radio", { name }) as HTMLInputElement;

/** The element that holds the message beside a field. */
export const messageOf = (field: "amount" | "hours" | "retries") => document.getElementById(`scenario-${field}-message`) as HTMLElement;
export const formMessage = () => document.getElementById("scenario-form-message") as HTMLElement;

/** The values of the five inputs, as the page holds them. */
export function pageValues() {
  return {
    amount: amountField().value,
    hours: hoursField().value,
    retries: retriesField().value,
    lateNight: lateNightSwitch().checked,
    unknownCall: unknownCallSwitch().checked,
  };
}

/** Types a value into a field after clearing it. An empty value only clears. */
export async function setText(user: ReturnType<typeof renderApp>["user"], field: HTMLElement, value: string) {
  await user.clear(field);
  if (value !== "") await user.type(field, value, { skipClick: false });
}

/** Fills the three fields with valid or chosen text. */
export async function fillFields(
  user: ReturnType<typeof renderApp>["user"],
  values: { amount?: string; hours?: string; retries?: string },
) {
  if (values.amount !== undefined) await setText(user, amountField(), values.amount);
  if (values.hours !== undefined) await setText(user, hoursField(), values.hours);
  if (values.retries !== undefined) await setText(user, retriesField(), values.retries);
}
