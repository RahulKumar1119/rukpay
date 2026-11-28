import { fireEvent } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { COPY } from "../lib/copy";
import { errorBody, locked, userPhone } from "../test/appHarness";
import {
  amountField,
  evaluateCalls,
  fillFields,
  formMessage,
  hoursField,
  lateNightSwitch,
  messageOf,
  openBuilder,
  retriesField,
  simulateButton,
  unknownCallSwitch,
} from "../test/scenarioHarness";

const { scenario } = COPY;
const TOP = "9007199254740991";
const OVER = "9007199254740992";

describe("the custom payment screen: values and messages", () => {
  it("takes typed and pasted text exactly as it comes, and toggles both switches", async () => {
    const { user } = await openBuilder();

    await user.type(amountField(), "1800");
    expect(amountField().value).toBe("1800");
    await user.clear(hoursField());
    await user.click(hoursField());
    await user.paste(" 1,000 abc ");
    expect(hoursField().value).toBe(" 1,000 abc ");
    await user.click(retriesField());
    await user.paste("00012");
    expect(retriesField().value).toBe("00012");

    expect(lateNightSwitch().checked).toBe(false);
    await user.click(lateNightSwitch());
    await user.click(unknownCallSwitch());
    expect(lateNightSwitch().checked).toBe(true);
    expect(unknownCallSwitch().checked).toBe(true);
    await user.click(lateNightSwitch());
    expect(lateNightSwitch().checked).toBe(false);
  });

  it("sets the number-field attributes the guidelines ask for and blocks nothing", async () => {
    await openBuilder();
    for (const field of [amountField(), hoursField(), retriesField()]) {
      expect(field.type).toBe("text");
      expect(field.getAttribute("inputmode")).toBe("numeric");
      expect(field.getAttribute("autocomplete")).toBe("off");
      expect(field.hasAttribute("maxlength")).toBe(false);
      expect(field.getAttribute("placeholder")).toMatch(/…$/);
    }
    // A paste is never cancelled.
    const event = new Event("paste", { bubbles: true, cancelable: true });
    amountField().dispatchEvent(event);
    expect(event.defaultPrevented).toBe(false);
  });

  it.each(["", "0", "-5", "12.5", "abc", OVER])("says a whole number is needed beside the amount %j and sends nothing", async (bad) => {
    const { user, fetchStub } = await openBuilder();
    await fillFields(user, { amount: bad, hours: "6", retries: "0" });

    await user.click(simulateButton());

    expect(messageOf("amount")).toHaveTextContent(scenario.amountError);
    expect(amountField()).toHaveAttribute("aria-invalid", "true");
    expect(amountField().getAttribute("aria-describedby")).toContain("scenario-amount-message");
    expect(amountField()).toHaveFocus();
    expect(evaluateCalls(fetchStub)).toHaveLength(0);
    // Every entered value is kept.
    expect(amountField().value).toBe(bad);
    expect(hoursField().value).toBe("6");

    // The message stays through other edits, then goes when the value is corrected.
    await user.type(hoursField(), "1");
    expect(messageOf("amount")).toHaveTextContent(scenario.amountError);
    await user.clear(amountField());
    await user.type(amountField(), "500");
    expect(messageOf("amount")).toBeEmptyDOMElement();
    expect(amountField()).not.toHaveAttribute("aria-invalid");
    expect(amountField().hasAttribute("aria-describedby")).toBe(false);
  });

  it.each([
    ["hours", "", scenario.hoursError],
    ["hours", "-1", scenario.hoursError],
    ["hours", "1.5", scenario.hoursError],
    ["hours", "abc", scenario.hoursError],
    ["hours", OVER, scenario.hoursError],
    ["retries", "", scenario.retriesError],
    ["retries", "-1", scenario.retriesError],
    ["retries", "1.5", scenario.retriesError],
    ["retries", "abc", scenario.retriesError],
    ["retries", OVER, scenario.retriesError],
  ] as const)("says what is needed beside the %s field for %j and sends nothing", async (field, bad, expected) => {
    const { user, fetchStub } = await openBuilder();
    await fillFields(user, { amount: "500", hours: "6", retries: "0" });
    await fillFields(user, { [field]: bad });

    await user.click(simulateButton());

    expect(messageOf(field)).toHaveTextContent(expected);
    const input = field === "hours" ? hoursField() : retriesField();
    expect(input).toHaveAttribute("aria-invalid", "true");
    expect(input).toHaveFocus();
    expect(amountField()).not.toHaveAttribute("aria-invalid");
    expect(evaluateCalls(fetchStub)).toHaveLength(0);

    await user.clear(input);
    await user.type(input, "0");
    expect(messageOf(field)).toBeEmptyDOMElement();
  });

  it("shows every bad field's message together and focuses the first one", async () => {
    const { user, fetchStub } = await openBuilder();
    await fillFields(user, { amount: "0", hours: "x", retries: "-2" });

    await user.click(simulateButton());

    expect(messageOf("amount")).toHaveTextContent(scenario.amountError);
    expect(messageOf("hours")).toHaveTextContent(scenario.hoursError);
    expect(messageOf("retries")).toHaveTextContent(scenario.retriesError);
    expect(amountField()).toHaveFocus();
    expect(evaluateCalls(fetchStub)).toHaveLength(0);
  });

  it("keeps a message while the person edits another field", async () => {
    const { user } = await openBuilder();
    await fillFields(user, { amount: "x", hours: "6", retries: "0" });
    await user.click(simulateButton());

    await user.click(lateNightSwitch());
    await user.clear(hoursField());
    await user.type(hoursField(), "9");

    expect(messageOf("amount")).toHaveTextContent(scenario.amountError);
  });

  it.each([
    ["1", "0", "0"],
    [TOP, TOP, TOP],
  ])("sends one request at the accepted bounds %s, %s, %s", async (amount, hours, retries) => {
    const { user, fetchStub } = await openBuilder();
    fetchStub.respond(200, locked());
    await fillFields(user, { amount, hours, retries });

    await user.click(simulateButton());

    const calls = evaluateCalls(fetchStub);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.body).toEqual({
      amount_inr: Number(amount),
      beneficiary_age_hours: Number(hours),
      is_late_night: false,
      active_unknown_call: false,
      rapid_retry_count: Number(retries),
    });
  });

  it("puts a server message that names a field beside that field and keeps every value", async () => {
    const { user, fetchStub } = await openBuilder();
    fetchStub.respond(400, { error: { code: "invalid_field", message: "Please check the amount and try again.", field: "amount_inr" } });
    await fillFields(user, { amount: "500", hours: "6", retries: "1" });
    await user.click(lateNightSwitch());

    await user.click(simulateButton());

    expect(await messageOfText("amount", "Please check the amount and try again.")).toBe(true);
    expect(amountField()).toHaveAttribute("aria-invalid", "true");
    expect(formMessage()).toBeEmptyDOMElement();
    expect(amountField().value).toBe("500");
    expect(hoursField().value).toBe("6");
    expect(retriesField().value).toBe("1");
    expect(lateNightSwitch().checked).toBe(true);
    expect(simulateButton()).toBeEnabled();
    // Any edit of that field removes a server message.
    await user.type(amountField(), "1");
    expect(messageOf("amount")).toBeEmptyDOMElement();
  });

  it("puts a server message without a field above Simulate, and any change removes it", async () => {
    const { user, fetchStub } = await openBuilder();
    fetchStub.respond(400, errorBody("invalid_request", "Please check the payment and try again."));
    await fillFields(user, { amount: "500", hours: "6", retries: "1" });

    await user.click(simulateButton());

    await userPhone().findByText("Please check the payment and try again.");
    expect(formMessage()).toHaveTextContent("Please check the payment and try again.");
    expect(messageOf("amount")).toBeEmptyDOMElement();
    expect(simulateButton()).toBeEnabled();
    fireEvent.click(unknownCallSwitch());
    expect(formMessage()).toBeEmptyDOMElement();
  });
});

async function messageOfText(field: "amount" | "hours" | "retries", text: string): Promise<boolean> {
  await userPhone().findByText(text);
  return messageOf(field).textContent === text;
}
