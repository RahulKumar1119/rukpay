import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { ExplanationItem } from "./lib/api";
import { COPY } from "./lib/copy";
import { PRESETS } from "./lib/presets";
import {
  errorBody,
  guardianPhone,
  HIGH_BUTTON,
  locked,
  MEDIUM_BUTTON,
  presetButton,
  SAFE_BUTTON,
  userPhone,
  view,
} from "./test/appHarness";
import {
  amountField,
  evaluateCalls,
  fillFields,
  formMessage,
  hoursField,
  lateNightSwitch,
  openBuilder,
  radio,
  retriesField,
  simulateButton,
  storyButton,
  unknownCallSwitch,
} from "./test/scenarioHarness";

const { scenario } = COPY;
const EXPLANATION: ExplanationItem[] = [
  { signal: "amount", points: 35, reason: "This is a very large payment." },
  { signal: "unknown_call", points: 20, reason: "A call from someone you do not know is going on." },
];
const NAV_PAY = () => userPhone().getByRole("button", { name: COPY.phoneNav.pay });
const APPROVE = "I Spoke With Them — Safe to Approve";

async function fillValid(user: Parameters<typeof fillFields>[0]) {
  await fillFields(user, { amount: "60000", hours: "2", retries: "1" });
}

describe("Simulate on the custom payment screen", () => {
  it("sends one evaluate request with the form values", async () => {
    const { user, fetchStub } = await openBuilder();
    fetchStub.respond(200, locked());
    await fillValid(user);
    await user.click(lateNightSwitch());
    await user.click(unknownCallSwitch());

    await user.click(simulateButton());

    const calls = evaluateCalls(fetchStub);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.method).toBe("POST");
    expect(calls[0]?.body).toEqual({
      amount_inr: 60000,
      beneficiary_age_hours: 2,
      is_late_night: true,
      active_unknown_call: true,
      rapid_retry_count: 1,
    });
  });

  it("removes the previous vault from both phones before the request, and disables every button while it is in flight", async () => {
    const { user, fetchStub } = await openBuilder();
    fetchStub.respond(200, locked());
    await user.click(presetButton(HIGH_BUTTON));
    await guardianPhone().findByRole("button", { name: APPROVE });
    await user.click(userPhone().getByRole("button", { name: COPY.phoneNav.custom }));
    const pending = fetchStub.defer();
    await fillValid(user);

    await user.click(simulateButton());

    // The old vault is gone from both phones while the new request is in flight.
    expect(guardianPhone().queryByRole("button", { name: APPROVE })).not.toBeInTheDocument();
    expect(userPhone().queryByRole("timer")).not.toBeInTheDocument();
    for (const name of [SAFE_BUTTON, MEDIUM_BUTTON, HIGH_BUTTON]) expect(presetButton(name)).toBeDisabled();
    expect(simulateButton()).toBeDisabled();
    expect(storyButton(scenario.digitalLabel)).toBeDisabled();
    expect(screen.getAllByText(scenario.checking).length).toBeGreaterThanOrEqual(2);
    expect(userPhone().getByText(scenario.checking)).toBeInTheDocument();
    expect(evaluateCalls(fetchStub)).toHaveLength(2);

    pending.respond(200, view("INSTANT_PASS", { settled: true, vault_id: "vault-new" }));
    await userPhone().findByText(COPY.userPanel.sentMessage);
    expect(presetButton(HIGH_BUTTON)).toBeEnabled();
  });

  it("switches to Pay and shows the state screen, the explanation and the guardian alert for a locked payment", async () => {
    const { user, fetchStub } = await openBuilder();
    fetchStub.respond(200, locked({ explanation: EXPLANATION }));
    await fillValid(user);

    await user.click(simulateButton());

    await userPhone().findByRole("timer");
    expect(NAV_PAY()).toHaveAttribute("aria-current", "page");
    expect(userPhone().queryByRole("button", { name: scenario.simulate })).not.toBeInTheDocument();
    expect(userPhone().getByText("This is a very large payment.")).toBeInTheDocument();
    expect(await guardianPhone().findByRole("button", { name: APPROVE })).toBeInTheDocument();
  });

  it("shows the payment-sent screen for a payment that passes", async () => {
    const { user, fetchStub } = await openBuilder();
    fetchStub.respond(200, view("INSTANT_PASS", { settled: true }));
    await fillFields(user, { amount: "450", hours: "720", retries: "0" });

    await user.click(simulateButton());

    await userPhone().findByText(COPY.userPanel.sentMessage);
    expect(NAV_PAY()).toHaveAttribute("aria-current", "page");
  });

  it("hides the masked payee line when no recipient was chosen", async () => {
    const { user, fetchStub } = await openBuilder();
    fetchStub.respond(200, view("INSTANT_PASS", { settled: true, metadata: { amount_inr: 450 } }));
    await fillFields(user, { amount: "450", hours: "720", retries: "0" });

    await user.click(simulateButton());

    await userPhone().findByText(COPY.userPanel.sentMessage);
    expect(userPhone().getByText(scenario.noRecipient)).toBeInTheDocument();
    expect(userPhone().queryByText(/XXXX|@/)).not.toBeInTheDocument();
  });

  it("keeps the builder, the values and the server's message after a 400, and enables the buttons again", async () => {
    const { user, fetchStub } = await openBuilder();
    fetchStub.respond(400, errorBody("invalid_request", "Please check the payment and try again."));
    await fillValid(user);
    await user.click(radio(/Neighbourhood shop/));

    await user.click(simulateButton());

    await userPhone().findByText("Please check the payment and try again.");
    expect(formMessage()).toHaveTextContent("Please check the payment and try again.");
    expect(amountField().value).toBe("60000");
    expect(retriesField().value).toBe("1");
    expect(radio(/Neighbourhood shop/).checked).toBe(true);
    expect(simulateButton()).toBeEnabled();
    expect(presetButton(HIGH_BUTTON)).toBeEnabled();
    expect(userPhone().queryByRole("timer")).not.toBeInTheDocument();
    expect(userPhone().getByRole("button", { name: COPY.phoneNav.custom })).toHaveAttribute("aria-current", "page");
  });

  it("shows the unreachable notice above the builder after a network failure, keeps the values and retries the same payment", async () => {
    const { user, fetchStub } = await openBuilder();
    fetchStub.reject();
    await fillValid(user);

    await user.click(simulateButton());

    await userPhone().findByText(COPY.unreachable.message);
    expect(amountField().value).toBe("60000");
    expect(hoursField().value).toBe("2");
    expect(simulateButton()).toBeEnabled();
    expect(userPhone().queryByRole("timer")).not.toBeInTheDocument();

    fetchStub.respond(200, locked());
    await user.click(userPhone().getByRole("button", { name: COPY.unreachable.retry }));
    await userPhone().findByRole("timer");
    const calls = evaluateCalls(fetchStub);
    expect(calls).toHaveLength(2);
    expect(calls[1]?.body).toEqual(calls[0]?.body);
  });

  it("keeps Simulate enabled whatever the fields hold, with no login or setup step", async () => {
    await openBuilder();
    expect(simulateButton()).toBeEnabled();
    expect(userPhone().queryByLabelText(/password|email|username/i)).not.toBeInTheDocument();
    expect(userPhone().queryByRole("button", { name: /log ?in|sign ?(in|up)|register/i })).not.toBeInTheDocument();
  });

  it("still sends the shipped body for each Preset and reaches its state", async () => {
    const { user, fetchStub } = await openBuilder();
    await user.click(storyButton(scenario.digitalLabel));
    fetchStub.respond(200, view("INSTANT_PASS", { settled: true })).respond(200, view("REALITY_CHECK")).respond(200, locked());

    const reached = [
      () => userPhone().findByText(COPY.userPanel.sentMessage),
      () => screen.findByRole("dialog"),
      () => userPhone().findByRole("timer"),
    ] as const;
    for (const [index, name] of [SAFE_BUTTON, MEDIUM_BUTTON, HIGH_BUTTON].entries()) {
      await user.click(presetButton(name));
      await reached[index]!();
      expect(evaluateCalls(fetchStub)[index]?.body).toEqual(PRESETS[index]?.request);
    }
    // A Preset press leaves the values of the form alone.
    await user.click(userPhone().getByRole("button", { name: COPY.phoneNav.custom }));
    expect(amountField().value).toBe("60000");
  });
});
