import { describe, expect, it } from "vitest";
import { COPY } from "../lib/copy";
import { DEMO_CONTACTS, FRAUD_SCENARIOS } from "../lib/scenario";
import { locked, userPhone } from "../test/appHarness";
import {
  amountField,
  evaluateCalls,
  fillFields,
  hoursField,
  lateNightSwitch,
  listCalls,
  openBuilder,
  pageValues,
  radio,
  retriesField,
  savedRecipient,
  simulateButton,
  storyButton,
  unknownCallSwitch,
} from "../test/scenarioHarness";

const { scenario } = COPY;
const SAVED = savedRecipient();
const BASE = { amount_inr: 18000, beneficiary_age_hours: 6, is_late_night: false, active_unknown_call: false, rapid_retry_count: 0 };

async function simulate(contactId: string) {
  const contact = DEMO_CONTACTS.find((c) => c.id === contactId)!;
  const h = await openBuilder();
  h.fetchStub.respond(200, locked());
  await fillFields(h.user, { amount: "18000", retries: "0" });
  await h.user.click(radio(new RegExp(contact.label)));
  await h.user.clear(hoursField());
  await h.user.type(hoursField(), "6");
  await h.user.click(simulateButton());
  return evaluateCalls(h.fetchStub);
}

describe("the custom payment screen: recipients", () => {
  it("shows the demo contacts first, the saved recipients second, and no radio chosen at first", async () => {
    await openBuilder([SAVED]);

    const radios = userPhone().getAllByRole("radio");
    expect(radios).toHaveLength(DEMO_CONTACTS.length + 1);
    expect(radios.every((r) => !(r as HTMLInputElement).checked)).toBe(true);
    const names = radios.map((r) => r.closest("label")?.textContent ?? "");
    expect(names[0]).toContain(DEMO_CONTACTS[0]!.label);
    expect(names[names.length - 1]).toContain("Aunt");
    expect(names[names.length - 1]).toContain("XXXX-XXXX-9001");
    expect(hoursField().readOnly).toBe(false);
    expect(userPhone().getByRole("heading", { name: scenario.demoGroup })).toBeInTheDocument();
    expect(userPhone().getByRole("heading", { name: scenario.savedGroup })).toBeInTheDocument();
  });

  it("asks for the saved recipients once, when the screen is shown", async () => {
    const { fetchStub } = await openBuilder([SAVED]);
    expect(listCalls(fetchStub)).toHaveLength(1);
    expect(listCalls(fetchStub)[0]?.method).toBe("GET");
  });

  it.each([
    ["shop", "upi_masked", "n***@okaxis"],
    ["new", "beneficiary_masked", "XXXX-XXXX-5518"],
    ["friend", "phone_masked", "+91-XXXXXX5521"],
  ] as const)("sends the %s demo contact in %s and in no other recipient field", async (id, key, masked) => {
    const calls = await simulate(id);

    expect(calls).toHaveLength(1);
    expect(calls[0]?.body).toEqual({ ...BASE, [key]: masked });
  });

  it("sends only the beneficiary id for a saved recipient and fills the hours read-only from its age", async () => {
    const h = await openBuilder([SAVED]);
    h.fetchStub.respond(200, locked());
    await fillFields(h.user, { amount: "18000", retries: "2" });
    await h.user.click(radio(/Aunt/));

    expect(hoursField().value).toBe("96");
    expect(hoursField().readOnly).toBe(true);
    expect(userPhone().getByText(scenario.savedAge)).toBeInTheDocument();
    await h.user.type(hoursField(), "5");
    expect(hoursField().value).toBe("96");

    await h.user.click(simulateButton());

    expect(evaluateCalls(h.fetchStub)[0]?.body).toEqual({
      amount_inr: 18000,
      beneficiary_age_hours: 96,
      is_late_night: false,
      active_unknown_call: false,
      rapid_retry_count: 2,
      beneficiary_id: SAVED.beneficiary_id,
    });
  });

  it("sends no masked field after a demo contact was chosen first and a saved recipient second", async () => {
    const h = await openBuilder([SAVED]);
    h.fetchStub.respond(200, locked());
    await fillFields(h.user, { amount: "100", retries: "0" });
    await h.user.click(radio(new RegExp(DEMO_CONTACTS[0]!.label)));
    await h.user.click(radio(/Aunt/));

    await h.user.click(simulateButton());

    const body = evaluateCalls(h.fetchStub)[0]?.body as Record<string, unknown>;
    expect(Object.keys(body).sort()).toEqual(
      ["active_unknown_call", "amount_inr", "beneficiary_age_hours", "beneficiary_id", "is_late_night", "rapid_retry_count"].sort(),
    );
  });

  it("sends no recipient field when none is chosen", async () => {
    const h = await openBuilder();
    h.fetchStub.respond(200, locked());
    await fillFields(h.user, { amount: "100", hours: "5", retries: "0" });

    await h.user.click(simulateButton());

    expect(evaluateCalls(h.fetchStub)[0]?.body).toEqual({
      amount_inr: 100,
      beneficiary_age_hours: 5,
      is_late_night: false,
      active_unknown_call: false,
      rapid_retry_count: 0,
    });
  });

  it("fills the hours with each demo contact's default and leaves them editable", async () => {
    const { user } = await openBuilder();
    for (const contact of DEMO_CONTACTS) {
      await user.click(radio(new RegExp(contact.label)));
      expect(hoursField().value).toBe(String(contact.defaultHours));
      expect(hoursField().readOnly).toBe(false);
    }
    await user.type(hoursField(), "7");
    expect(hoursField().value).toBe(`${DEMO_CONTACTS[3]!.defaultHours}7`);
  });

  it("says in calm words that saved recipients cannot be shown, and keeps the demo contacts usable", async () => {
    const { user, fetchStub } = await openBuilder("fail");

    expect(userPhone().getByText(scenario.savedLoadFailed)).toBeInTheDocument();
    expect(userPhone().queryByText(/500|Something broke/)).not.toBeInTheDocument();
    fetchStub.respond(200, locked());
    await fillFields(user, { amount: "100", retries: "0" });
    await user.click(radio(new RegExp(DEMO_CONTACTS[0]!.label)));
    await user.click(simulateButton());
    expect(evaluateCalls(fetchStub)).toHaveLength(1);
  });

  it("says no recipients are saved yet for an empty list", async () => {
    await openBuilder([]);
    expect(userPhone().getByText(scenario.savedEmpty)).toBeInTheDocument();
    expect(userPhone().queryByText(scenario.savedLoadFailed)).not.toBeInTheDocument();
  });
});

describe("the custom payment screen: stories", () => {
  it.each(FRAUD_SCENARIOS.map((story) => [story.label, story] as const))(
    "%s sets its five values, shows its description and sends nothing",
    async (label, story) => {
      const { user, fetchStub } = await openBuilder();
      const before = evaluateCalls(fetchStub).length;

      expect(userPhone().getByText(story.description)).toBeVisible();
      await user.click(storyButton(label));

      expect(pageValues()).toEqual({
        amount: story.amount,
        hours: story.hours,
        retries: story.retries,
        lateNight: story.lateNight,
        unknownCall: story.unknownCall,
      });
      expect(evaluateCalls(fetchStub)).toHaveLength(before);
    },
  );

  it("lists the three stories in order", async () => {
    await openBuilder();
    const names = userPhone()
      .getAllByRole("button")
      .map((b) => b.textContent)
      .filter((t) => FRAUD_SCENARIOS.some((s) => s.label === t));
    expect(names).toEqual(FRAUD_SCENARIOS.map((s) => s.label));
  });

  it("keeps a chosen demo contact and clears a saved recipient (C-2)", async () => {
    const { user } = await openBuilder([SAVED]);

    await user.click(radio(new RegExp(DEMO_CONTACTS[1]!.label)));
    await user.click(storyButton(scenario.digitalLabel));
    expect(radio(new RegExp(DEMO_CONTACTS[1]!.label)).checked).toBe(true);
    expect(hoursField().value).toBe("2");
    expect(hoursField().readOnly).toBe(false);

    await user.click(radio(/Aunt/));
    await user.click(storyButton(scenario.kycLabel));
    expect(userPhone().getAllByRole("radio").every((r) => !(r as HTMLInputElement).checked)).toBe(true);
    expect(hoursField().readOnly).toBe(false);
    expect(hoursField().value).toBe("3");
    expect(amountField().value).toBe("4999");
    expect(retriesField().value).toBe("2");
    expect(lateNightSwitch().checked).toBe(false);
    expect(unknownCallSwitch().checked).toBe(false);
  });
});
