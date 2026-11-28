import { describe, expect, it } from "vitest";

import { avoidWordsIn } from "../test/avoidWords";
import { COPY } from "./copy";
import { PRESETS } from "./presets";
import {
  applyFraudScenario,
  buildRequest,
  checkValues,
  DEMO_CONTACTS,
  findContact,
  FRAUD_SCENARIO_KEEPS_DEMO_CONTACT,
  FRAUD_SCENARIOS,
  maskedField,
  parseWholeNumber,
  toPaymentScenario,
  type RecipientChoice,
  type ScenarioForm,
  type ScenarioValues,
} from "./scenario";

// The three formats that `store.ValidateMasked` accepts, copied from backend/internal/store/mask.go.
const VALIDATE_MASKED = {
  account: /^XXXX-XXXX-\d{4}$/,
  phone: /^\+91-X{6}\d{4}$/,
  upi: /^[A-Za-z0-9]\*\*\*@[A-Za-z0-9.-]+$/,
};
const matchingFormats = (value: string): string[] =>
  Object.entries(VALIDATE_MASKED)
    .filter(([, pattern]) => pattern.test(value))
    .map(([name]) => name);

const RECIPIENT_KEYS = ["beneficiary_id", "beneficiary_masked", "upi_masked", "phone_masked", "payer_account_masked"];
const SIGNAL_KEYS = ["active_unknown_call", "amount_inr", "beneficiary_age_hours", "is_late_night", "rapid_retry_count"];

const VALUES: ScenarioValues = { amount: "18000", hours: "6", retries: "0", lateNight: false, unknownCall: true };
const NONE: RecipientChoice = { kind: "none" };
const SAVED: RecipientChoice = {
  kind: "saved",
  id: "0123456789abcdef0123456789abcdef",
  label: "Aunt",
  masked: "XXXX-XXXX-9001",
  ageHours: 96,
};

describe("the demo contacts", () => {
  it("are four built-in entries in a fixed order", () => {
    expect(DEMO_CONTACTS.map((c) => c.id)).toEqual(["shop", "friend", "new", "fresh"]);
    expect(DEMO_CONTACTS.length).toBeGreaterThanOrEqual(3);
    expect(DEMO_CONTACTS.length).toBeLessThanOrEqual(6);
  });

  it("hold the labels, masked values and default ages of the design", () => {
    expect(DEMO_CONTACTS.map(({ label, masked, defaultHours }) => ({ label, masked, defaultHours }))).toEqual([
      { label: "Neighbourhood shop", masked: "n***@okaxis", defaultHours: 720 },
      { label: "Family friend", masked: "+91-XXXXXX5521", defaultHours: 2400 },
      { label: "New contact", masked: "XXXX-XXXX-5518", defaultHours: 6 },
      { label: "Just added contact", masked: "XXXX-XXXX-7743", defaultHours: 1 },
    ]);
  });

  it("each have a masked value in exactly one of the three formats that the backend accepts", () => {
    for (const contact of DEMO_CONTACTS) expect(matchingFormats(contact.masked), contact.id).toHaveLength(1);
    expect(DEMO_CONTACTS.map((c) => matchingFormats(c.masked)[0])).toEqual(["upi", "phone", "account", "account"]);
  });

  it("have different labels and different masked values, and none of them is the masked value of a Preset", () => {
    expect(new Set(DEMO_CONTACTS.map((c) => c.label)).size).toBe(DEMO_CONTACTS.length);
    expect(new Set(DEMO_CONTACTS.map((c) => c.masked)).size).toBe(DEMO_CONTACTS.length);
    const presetValues = PRESETS.map((p) => p.payeeMasked);
    for (const contact of DEMO_CONTACTS) expect(presetValues, contact.id).not.toContain(contact.masked);
  });

  it("have plain labels: 1 to 40 characters, no Avoid_Word, no run of five digits, no @", () => {
    for (const { label } of DEMO_CONTACTS) {
      expect(label.length).toBeGreaterThanOrEqual(1);
      expect(label.length).toBeLessThanOrEqual(40);
      expect(avoidWordsIn(label), label).toEqual([]);
      expect(label).not.toMatch(/[0-9]{5}/);
      expect(label).not.toContain("@");
    }
  });

  it("have default ages that are whole hours, with one of 72 or more and one under 24", () => {
    for (const { defaultHours } of DEMO_CONTACTS) {
      expect(Number.isInteger(defaultHours)).toBe(true);
      expect(defaultHours).toBeGreaterThanOrEqual(0);
      expect(defaultHours).toBeLessThanOrEqual(9_007_199_254_740_991);
    }
    expect(DEMO_CONTACTS.some((c) => c.defaultHours >= 72)).toBe(true);
    expect(DEMO_CONTACTS.some((c) => c.defaultHours < 24)).toBe(true);
  });

  it("take their labels from copy.ts", () => {
    expect(DEMO_CONTACTS.map((c) => c.label)).toEqual([
      COPY.scenario.contactShop,
      COPY.scenario.contactFriend,
      COPY.scenario.contactNew,
      COPY.scenario.contactFresh,
    ]);
  });

  it("are found by id, and an unknown id finds nothing", () => {
    expect(findContact("friend")?.masked).toBe("+91-XXXXXX5521");
    expect(findContact("nobody")).toBeUndefined();
    expect(findContact("constructor")).toBeUndefined();
  });
});

describe("maskedField", () => {
  it("sends an account in beneficiary_masked, a phone number in phone_masked and a UPI id in upi_masked", () => {
    expect(maskedField("XXXX-XXXX-4821")).toBe("beneficiary_masked");
    expect(maskedField("+91-XXXXXX3210")).toBe("phone_masked");
    expect(maskedField("r***@okaxis")).toBe("upi_masked");
  });

  it("gives each demo contact the field that matches its format", () => {
    expect(DEMO_CONTACTS.map((c) => maskedField(c.masked))).toEqual([
      "upi_masked",
      "phone_masked",
      "beneficiary_masked",
      "beneficiary_masked",
    ]);
  });
});

describe("the three stories", () => {
  it("are in screen order with the labels of the requirements", () => {
    expect(FRAUD_SCENARIOS.map((s) => s.id)).toEqual(["digital", "courier", "kyc"]);
    expect(FRAUD_SCENARIOS.map((s) => s.label)).toEqual(["Digital arrest call", "Courier and customs demand", "KYC expiry notice"]);
  });

  it("set the exact values of Requirement 7", () => {
    const values = FRAUD_SCENARIOS.map(({ amount, hours, retries, lateNight, unknownCall }) => ({ amount, hours, retries, lateNight, unknownCall }));
    expect(values).toEqual([
      { amount: "60000", hours: "2", retries: "0", lateNight: true, unknownCall: true },
      { amount: "12500", hours: "5", retries: "1", lateNight: false, unknownCall: true },
      { amount: "4999", hours: "3", retries: "2", lateNight: false, unknownCall: false },
    ]);
  });

  it("write the numbers as plain digits that pass the form's own check", () => {
    for (const story of FRAUD_SCENARIOS) {
      for (const text of [story.amount, story.hours, story.retries]) expect(text).toMatch(/^[0-9]+$/);
      expect(checkValues(story)).toEqual({});
    }
  });

  it("describe the story in at most 2 sentences and 30 words, with the word simulation, and claim no outcome", () => {
    for (const story of FRAUD_SCENARIOS) {
      expect(story.description).toMatch(/simulat/i);
      expect(story.description.split(/\s+/).length, story.id).toBeLessThanOrEqual(30);
      expect(story.description.split(/[.!?]\s+/).filter(Boolean).length, story.id).toBeLessThanOrEqual(2);
      expect(story.description).not.toMatch(/approv|held|hold|block|cancel/i);
      expect(avoidWordsIn(story.label)).toEqual([]);
      expect(avoidWordsIn(story.description)).toEqual([]);
    }
  });

  it("take their texts from copy.ts", () => {
    expect(FRAUD_SCENARIOS.map((s) => s.description)).toEqual([COPY.scenario.digitalText, COPY.scenario.courierText, COPY.scenario.kycText]);
  });
});

describe("buildRequest", () => {
  it("sends the five values as numbers and booleans, and nothing else, when no recipient is chosen", () => {
    expect(buildRequest(VALUES, NONE)).toStrictEqual({
      amount_inr: 18000,
      beneficiary_age_hours: 6,
      is_late_night: false,
      active_unknown_call: true,
      rapid_retry_count: 0,
    });
  });

  it("sends the shop's UPI value in upi_masked and no other recipient field", () => {
    expect(buildRequest(VALUES, { kind: "demo", id: "shop" })).toStrictEqual({
      amount_inr: 18000,
      beneficiary_age_hours: 6,
      is_late_night: false,
      active_unknown_call: true,
      rapid_retry_count: 0,
      upi_masked: "n***@okaxis",
    });
  });

  it("sends the friend's phone value in phone_masked and no other recipient field", () => {
    const body = buildRequest(VALUES, { kind: "demo", id: "friend" });
    expect(Object.keys(body).filter((k) => RECIPIENT_KEYS.includes(k))).toEqual(["phone_masked"]);
    expect(body.phone_masked).toBe("+91-XXXXXX5521");
  });

  it("sends an account value in beneficiary_masked and no other recipient field", () => {
    for (const id of ["new", "fresh"]) {
      const contact = findContact(id);
      const body = buildRequest(VALUES, { kind: "demo", id });
      expect(Object.keys(body).filter((k) => RECIPIENT_KEYS.includes(k)), id).toEqual(["beneficiary_masked"]);
      expect(body.beneficiary_masked).toBe(contact?.masked);
    }
  });

  it("sends only beneficiary_id for a saved recipient, whatever its masked value looks like", () => {
    const body = buildRequest({ ...VALUES, hours: "96" }, SAVED);
    expect(body).toStrictEqual({
      amount_inr: 18000,
      beneficiary_age_hours: 96,
      is_late_night: false,
      active_unknown_call: true,
      rapid_retry_count: 0,
      beneficiary_id: SAVED.kind === "saved" ? SAVED.id : "",
    });
    for (const masked of ["r***@okaxis", "+91-XXXXXX3210", "XXXX-XXXX-4821"]) {
      const other = buildRequest(VALUES, { ...(SAVED as Extract<RecipientChoice, { kind: "saved" }>), masked });
      expect(Object.keys(other).filter((k) => RECIPIENT_KEYS.includes(k))).toEqual(["beneficiary_id"]);
    }
  });

  it("sends the hours and retries the form holds, read in decimal", () => {
    const body = buildRequest({ amount: " 007 ", hours: "0", retries: "9007199254740991", lateNight: true, unknownCall: false }, NONE);
    expect(body).toMatchObject({ amount_inr: 7, beneficiary_age_hours: 0, rapid_retry_count: 9_007_199_254_740_991, is_late_night: true, active_unknown_call: false });
    expect(Object.keys(body).sort()).toEqual(SIGNAL_KEYS);
  });

  it("sends none of the four recipient fields for a demo id that is not in the list", () => {
    const body = buildRequest(VALUES, { kind: "demo", id: "someone@okaxis" });
    expect(Object.keys(body).sort()).toEqual(SIGNAL_KEYS);
  });

  it("refuses a value that did not pass the check, without repeating it", () => {
    for (const bad of [{ amount: "0" }, { amount: "" }, { hours: "-1" }, { retries: "1.5" }, { amount: "9007199254740992" }]) {
      let message = "";
      try {
        buildRequest({ ...VALUES, ...bad }, NONE);
      } catch (err) {
        expect(err).toBeInstanceOf(RangeError);
        message = (err as Error).message;
      }
      expect(message, JSON.stringify(bad)).not.toBe("");
      for (const value of Object.values(bad)) if (value !== "") expect(message).not.toContain(value);
    }
  });
});

describe("toPaymentScenario", () => {
  it("names the payee and masked value of a demo contact, with the night or day time", () => {
    expect(toPaymentScenario({ ...VALUES, lateNight: true }, { kind: "demo", id: "new" })).toEqual({
      payeeLabel: "New contact",
      payeeMasked: "XXXX-XXXX-5518",
      timeLabel: "Late at night",
      request: buildRequest({ ...VALUES, lateNight: true }, { kind: "demo", id: "new" }),
    });
    expect(toPaymentScenario(VALUES, { kind: "demo", id: "shop" }).timeLabel).toBe("During the day");
  });

  it("names a saved recipient by its label and masked value", () => {
    const scenario = toPaymentScenario({ ...VALUES, hours: "96" }, SAVED);
    expect(scenario.payeeLabel).toBe("Aunt");
    expect(scenario.payeeMasked).toBe("XXXX-XXXX-9001");
    expect(scenario.request.beneficiary_id).toBe("0123456789abcdef0123456789abcdef");
  });

  it("says no recipient was chosen, with an empty masked value, when none is", () => {
    const scenario = toPaymentScenario(VALUES, NONE);
    expect(scenario.payeeLabel).toBe("No recipient chosen");
    expect(scenario.payeeMasked).toBe("");
  });
});

describe("checkValues", () => {
  it("accepts an amount of 1 and hours and retries of 0, and names each bad field", () => {
    expect(checkValues({ ...VALUES, amount: "1", hours: "0", retries: "0" })).toEqual({});
    expect(checkValues({ ...VALUES, amount: "0" })).toEqual({ amount: true });
    expect(checkValues({ ...VALUES, amount: "", hours: "x", retries: "-1" })).toEqual({ amount: true, hours: true, retries: true });
    expect(checkValues({ ...VALUES, hours: "9007199254740992" })).toEqual({ hours: true });
  });

  it("reads the same text the same way as parseWholeNumber", () => {
    expect(parseWholeNumber("0", 1n)).toBeNull();
    expect(parseWholeNumber("0", 0n)).toBe(0);
  });
});

describe("a story press and the recipient (design conflict C-2)", () => {
  const form = (recipient: RecipientChoice): ScenarioForm => ({ ...VALUES, hours: "720", recipient });
  const story = FRAUD_SCENARIOS[0];

  it("follows Requirement 7.8 by default: the demo contact stays", () => {
    expect(FRAUD_SCENARIO_KEEPS_DEMO_CONTACT).toBe(true);
    const next = applyFraudScenario(form({ kind: "demo", id: "shop" }), story);
    expect(next.recipient).toEqual({ kind: "demo", id: "shop" });
  });

  it("clears a saved recipient, which both readings agree on", () => {
    expect(applyFraudScenario(form(SAVED), story).recipient).toEqual(NONE);
    expect(applyFraudScenario(form(SAVED), story, false).recipient).toEqual(NONE);
  });

  it("follows Requirement 6.9 when the choice is turned off: the demo contact is cleared too", () => {
    expect(applyFraudScenario(form({ kind: "demo", id: "shop" }), story, false).recipient).toEqual(NONE);
    expect(applyFraudScenario(form(NONE), story, false).recipient).toEqual(NONE);
  });

  it("replaces all five values with the story's, whatever the recipient, and leaves the old form as it was", () => {
    const before = form({ kind: "demo", id: "friend" });
    const snapshot = JSON.stringify(before);
    for (const keeps of [true, false]) {
      const next = applyFraudScenario(before, story, keeps);
      expect({ amount: next.amount, hours: next.hours, retries: next.retries, lateNight: next.lateNight, unknownCall: next.unknownCall }).toEqual({
        amount: "60000",
        hours: "2",
        retries: "0",
        lateNight: true,
        unknownCall: true,
      });
    }
    expect(JSON.stringify(before)).toBe(snapshot);
  });

  it("leaves the demo contact's request fields in the body after a story, so the contact still counts for repeat scoring", () => {
    const next = applyFraudScenario(form({ kind: "demo", id: "shop" }), FRAUD_SCENARIOS[1]);
    expect(buildRequest(next, next.recipient)).toMatchObject({ amount_inr: 12500, beneficiary_age_hours: 5, upi_masked: "n***@okaxis" });
  });
});
