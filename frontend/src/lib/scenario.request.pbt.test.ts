import fc from "fast-check";
import { describe, expect, it } from "vitest";

import { PBT_RUNS } from "../test/pbt";
import { installFetchStub, makeView } from "../test/stubs";
import { evaluate, type EvaluateRequest } from "./api";
import { redactObject } from "./privacyMasker";
import { PRESETS, type PaymentScenario } from "./presets";
import { buildRequest, DEMO_CONTACTS, MAX_SAFE, toPaymentScenario, type RecipientChoice, type ScenarioValues } from "./scenario";

/** What each demo contact sends and in which field, written out here and not read from the code under test. */
const CONTACT_BODY: Record<string, Record<string, string>> = {
  shop: { upi_masked: "n***@okaxis" },
  friend: { phone_masked: "+91-XXXXXX5521" },
  new: { beneficiary_masked: "XXXX-XXXX-5518" },
  fresh: { beneficiary_masked: "XXXX-XXXX-7743" },
};
const ALLOWED_KEYS = [
  "amount_inr",
  "beneficiary_age_hours",
  "is_late_night",
  "active_unknown_call",
  "rapid_retry_count",
  "payer_account_masked",
  "beneficiary_masked",
  "upi_masked",
  "phone_masked",
  "beneficiary_id",
];

const spaces = fc.integer({ min: 0, max: 3 }).map((n) => " ".repeat(n));
const zeros = fc.integer({ min: 0, max: 4 }).map((n) => "0".repeat(n));
/** A whole number as typed: outer spaces and leading zeros allowed. The number it stands for comes with it. */
const typed = (min: bigint): fc.Arbitrary<{ text: string; value: number }> =>
  fc
    .tuple(
      fc.oneof(fc.bigInt({ min, max: MAX_SAFE }), fc.constantFrom(min, min + 1n, MAX_SAFE, MAX_SAFE - 1n), fc.bigInt({ min, max: 100_000n })),
      spaces,
      zeros,
      spaces,
    )
    .map(([n, before, lead, after]) => ({ text: `${before}${lead}${n.toString()}${after}`, value: Number(n) }));

const savedRecipient: fc.Arbitrary<RecipientChoice> = fc.record({
  kind: fc.constant("saved" as const),
  id: fc.stringMatching(/^[0-9a-f]{32}$/),
  label: fc.string({ minLength: 1, maxLength: 40 }),
  masked: fc.constantFrom("XXXX-XXXX-4821", "+91-XXXXXX3210", "r***@okaxis"),
  ageHours: fc.nat({ max: 100_000 }),
});
const recipient: fc.Arbitrary<RecipientChoice> = fc.oneof(
  fc.constant<RecipientChoice>({ kind: "none" }),
  fc.constantFrom(...DEMO_CONTACTS).map((c): RecipientChoice => ({ kind: "demo", id: c.id })),
  savedRecipient,
);

interface Form {
  values: ScenarioValues;
  numbers: { amount: number; hours: number; retries: number };
  recipient: RecipientChoice;
}
const validForm: fc.Arbitrary<Form> = fc
  .tuple(typed(1n), typed(0n), typed(0n), fc.boolean(), fc.boolean(), recipient)
  .map(([amount, hours, retries, lateNight, unknownCall, who]) => ({
    values: { amount: amount.text, hours: hours.text, retries: retries.text, lateNight, unknownCall },
    numbers: { amount: amount.value, hours: hours.value, retries: retries.value },
    recipient: who,
  }));

/** The body Requirements 6 and 8 describe, built from the numbers directly. */
function expectedBody(form: Form): Record<string, unknown> {
  const body: Record<string, unknown> = {
    amount_inr: form.numbers.amount,
    beneficiary_age_hours: form.numbers.hours,
    is_late_night: form.values.lateNight,
    active_unknown_call: form.values.unknownCall,
    rapid_retry_count: form.numbers.retries,
  };
  if (form.recipient.kind === "demo") Object.assign(body, CONTACT_BODY[form.recipient.id]);
  if (form.recipient.kind === "saved") body.beneficiary_id = form.recipient.id;
  return body;
}

const SHIPPED_PRESET_JSON = [
  '{"amount_inr":450,"beneficiary_age_hours":720,"is_late_night":false,"active_unknown_call":false,"rapid_retry_count":0,"upi_masked":"s***@okaxis"}',
  '{"amount_inr":18000,"beneficiary_age_hours":6,"is_late_night":false,"active_unknown_call":false,"rapid_retry_count":0,"beneficiary_masked":"XXXX-XXXX-3307"}',
  '{"amount_inr":85000,"beneficiary_age_hours":1,"is_late_night":true,"active_unknown_call":true,"rapid_retry_count":0,"beneficiary_masked":"XXXX-XXXX-4821"}',
];

describe("request body properties", () => {
  // Feature: risk-intelligence, Property 31: The request body equals the form
  // Validates: Requirements 6.3, 6.4, 6.5, 6.7, 8.1, 8.6, 22.3, 22.4
  it("Property 31: buildRequest holds the five values and exactly the recipient fields, and no other key", () => {
    fc.assert(
      fc.property(validForm, (form) => {
        const body = buildRequest(form.values, form.recipient);
        expect(body).toStrictEqual(expectedBody(form));
        expect(Object.keys(body).every((key) => ALLOWED_KEYS.includes(key))).toBe(true);
      }),
      { numRuns: PBT_RUNS },
    );
  });

  // Feature: risk-intelligence, Property 31: The request body equals the form
  // Validates: Requirements 6.3, 6.4, 6.5, 6.7
  it("Property 31: a demo contact sends one masked field, a saved recipient sends beneficiary_id and no masked field, no recipient sends none", () => {
    fc.assert(
      fc.property(validForm, (form) => {
        const body = buildRequest(form.values, form.recipient);
        const recipientKeys = Object.keys(body).filter((key) => ["beneficiary_id", "beneficiary_masked", "upi_masked", "phone_masked"].includes(key));
        if (form.recipient.kind === "none") expect(recipientKeys).toEqual([]);
        if (form.recipient.kind === "demo") {
          expect(recipientKeys).toHaveLength(1);
          expect(recipientKeys[0]).not.toBe("beneficiary_id");
        }
        if (form.recipient.kind === "saved") expect(recipientKeys).toEqual(["beneficiary_id"]);
        // The payer's own account is never sent from this form.
        expect(Object.keys(body)).not.toContain("payer_account_masked");
      }),
      { numRuns: PBT_RUNS },
    );
  });

  // Feature: risk-intelligence, Property 31: The request body equals the form
  // Validates: Requirements 8.6, 22.3
  it("Property 31: redactObject returns the body unchanged, so masking changes no value", () => {
    fc.assert(
      fc.property(validForm, (form) => {
        const body = buildRequest(form.values, form.recipient);
        expect(redactObject(body)).toStrictEqual(body);
      }),
      { numRuns: PBT_RUNS },
    );
  });

  // Feature: risk-intelligence, Property 31: The request body equals the form
  // Validates: Requirements 8.1, 8.6, 8.9
  it("Property 31: the request that reaches fetch is the built body, as JSON, for the lower and upper bounds too", async () => {
    const stub = installFetchStub();
    await fc.assert(
      fc.asyncProperty(validForm, async (form) => {
        const body = buildRequest(form.values, form.recipient);
        stub.respond(200, makeView("INSTANT_PASS"));
        await evaluate(body);
        const sent = stub.calls[stub.calls.length - 1];
        expect(sent?.method).toBe("POST");
        expect(sent?.body).toStrictEqual(expectedBody(form));
      }),
      { numRuns: PBT_RUNS },
    );
  });

  // Feature: risk-intelligence, Property 31: The request body equals the form
  // Validates: Requirements 6.7
  it("Property 31: text typed or pasted as a recipient never reaches the body", () => {
    const text = fc.string({ minLength: 1, maxLength: 40 });
    fc.assert(
      fc.property(validForm, text, text, (form, id, masked) => {
        fc.pre(!DEMO_CONTACTS.some((contact) => contact.id === id));
        // An id that is not a demo contact's sends no recipient field, whatever else the object holds.
        const odd = { kind: "demo", id, masked, label: id } as unknown as RecipientChoice;
        expect(buildRequest(form.values, odd)).toStrictEqual(expectedBody({ ...form, recipient: { kind: "none" } }));
        // A real contact sends its own value, even when the object also carries other text.
        const real = { kind: "demo", id: "shop", masked, label: id } as unknown as RecipientChoice;
        expect(buildRequest(form.values, real)).toStrictEqual(expectedBody({ ...form, recipient: { kind: "demo", id: "shop" } }));
      }),
      { numRuns: PBT_RUNS },
    );
  });

  // Feature: risk-intelligence, Property 31: The request body equals the form
  // Validates: Requirements 6.3, 8.1
  it("Property 31: toPaymentScenario carries the same request, shows a masked value or none, and never shows a raw one", () => {
    fc.assert(
      fc.property(validForm, (form) => {
        const scenario = toPaymentScenario(form.values, form.recipient);
        expect(scenario.request).toStrictEqual(buildRequest(form.values, form.recipient));
        expect(scenario.timeLabel).toBe(form.values.lateNight ? "Late at night" : "During the day");
        if (form.recipient.kind === "none") {
          expect(scenario.payeeMasked).toBe("");
          expect(scenario.payeeLabel).toBe("No recipient chosen");
        } else if (form.recipient.kind === "saved") {
          expect(scenario.payeeLabel).toBe(form.recipient.label);
          expect(scenario.payeeMasked).toBe(form.recipient.masked);
        } else {
          const sent = Object.values(CONTACT_BODY[form.recipient.id] ?? {});
          expect(sent).toContain(scenario.payeeMasked);
        }
      }),
      { numRuns: PBT_RUNS },
    );
  });

  // Feature: risk-intelligence, Property 31: The request body equals the form
  // Validates: Requirements 8.9
  it("Property 31: the three Presets keep their shipped bodies, byte for byte, and still fit a PaymentScenario", () => {
    expect(PRESETS.map((p) => JSON.stringify(p.request))).toEqual(SHIPPED_PRESET_JSON);
    for (const preset of PRESETS) {
      const asScenario: PaymentScenario = preset;
      expect(redactObject(asScenario.request)).toStrictEqual(preset.request);
      expect(Object.keys(preset.request).every((key) => ALLOWED_KEYS.includes(key))).toBe(true);
      expect(Object.keys(preset.request)).not.toContain("beneficiary_id");
    }
    expect(PRESETS.map((p) => p.id)).toEqual(["safe", "medium", "high"]);
  });

  it("Property 31: the body type is the shipped EvaluateRequest, so no key can be added without a type change", () => {
    const body: EvaluateRequest = buildRequest(
      { amount: "1", hours: "0", retries: "0", lateNight: false, unknownCall: false },
      { kind: "none" },
    );
    expect(Object.keys(body)).toHaveLength(5);
  });
});
