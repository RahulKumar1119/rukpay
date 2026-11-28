import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { PBT_RUNS } from "../test/pbt";
import type { BeneficiaryView, RiskIndicator } from "./api";
import { ageText, careText, indicatorSentences, trustText } from "./beneficiaries";

const CODES: RiskIndicator[] = [
  "ADDED_RECENTLY",
  "ADDED_UNDER_PRESSURE",
  "NOT_VERIFIED",
  "WAITING_PERIOD",
  "FIRST_PAYMENT_LARGE",
  "EXTRA_CARE_ON",
];
// The fixed sentences, written out here and not read from the code under test.
const FIXED: Record<Exclude<RiskIndicator, "ADDED_RECENTLY">, string> = {
  ADDED_UNDER_PRESSURE: "It was added in a hurry, or the checks were not passed.",
  NOT_VERIFIED: "It has not been checked yet.",
  WAITING_PERIOD: "RukPay is still waiting before it can be trusted.",
  FIRST_PAYMENT_LARGE: "The first payment was large.",
  EXTRA_CARE_ON: "Extra care is on.",
};
const hours = fc.oneof(fc.integer({ min: 0, max: 100 }), fc.integer({ min: 0, max: Number.MAX_SAFE_INTEGER }));

/** The time text, from the rules of Requirement 21.1 written again from scratch. */
function agoOracle(h: number): string {
  if (h < 1) return "less than 1 hour ago";
  if (h < 48) return `${h} ${h === 1 ? "hour" : "hours"} ago`;
  const days = Math.floor(h / 24);
  return `${days} ${days === 1 ? "day" : "days"} ago`;
}

function viewWith(
  indicators: RiskIndicator[],
  age: number,
  trust: "NEW" | "TRUSTED",
  care: "EXTRA_CARE" | "STANDARD",
): BeneficiaryView {
  return {
    beneficiary_id: "0".repeat(32),
    label: "Aunt",
    identifier_masked: "XXXX-XXXX-9001",
    added_at: 0,
    age_hours: age,
    trust_level: trust,
    protection_level: care,
    pressure_flag: false,
    trust_eligible_at: 0,
    indicators,
  };
}

/**
 * Property 39: the age and indicator text come from the view. One sentence for
 * each indicator, in the order received, and none for a code that is not there.
 */
describe("Property 39: indicator and age text come from the view", () => {
  it("gives one sentence for each indicator in the order received, with the age in the first", () => {
    fc.assert(
      fc.property(fc.array(fc.constantFrom(...CODES), { maxLength: 12 }), hours, (indicators, age) => {
        const sentences = indicatorSentences(viewWith(indicators, age, "NEW", "STANDARD"));
        expect(sentences).toHaveLength(indicators.length);
        indicators.forEach((code, i) => {
          const expected = code === "ADDED_RECENTLY" ? `Added ${agoOracle(age)}` : FIXED[code];
          expect(sentences[i]).toBe(expected);
        });
      }),
      { numRuns: PBT_RUNS },
    );
  });

  it("writes no sentence for a code that is not in the list", () => {
    fc.assert(
      fc.property(fc.subarray(CODES), hours, (indicators, age) => {
        const text = indicatorSentences(viewWith(indicators, age, "NEW", "STANDARD")).join(" | ");
        for (const code of CODES.filter((c) => !indicators.includes(c))) {
          const sentence = code === "ADDED_RECENTLY" ? "Added " : FIXED[code];
          expect(text.includes(sentence)).toBe(false);
        }
      }),
      { numRuns: PBT_RUNS },
    );
  });

  it("writes the age in whole hours under 48 and whole days from 48, and never below 0", () => {
    fc.assert(
      fc.property(fc.oneof(hours, fc.integer({ min: -50, max: -1 })), (age) => {
        expect(ageText(age)).toBe(agoOracle(Math.max(0, age)));
      }),
      { numRuns: PBT_RUNS },
    );
  });

  it("shows trust and care in plain words and never as a code", () => {
    fc.assert(
      fc.property(
        fc.constantFrom("NEW" as const, "TRUSTED" as const),
        fc.constantFrom("EXTRA_CARE" as const, "STANDARD" as const),
        (trust, care) => {
          const view = viewWith([], 5, trust, care);
          expect(trustText(view)).toBe(trust === "TRUSTED" ? "Trusted" : "Not trusted yet");
          expect(careText(view)).toBe(care === "EXTRA_CARE" ? "Extra care is on" : "Standard care");
          expect(`${trustText(view)} ${careText(view)}`).not.toMatch(/[A-Z]+_[A-Z]+/);
        },
      ),
      { numRuns: PBT_RUNS },
    );
  });

  it("gives the same sentences for the same view every time", () => {
    const view = viewWith(CODES, 30, "NEW", "STANDARD");
    expect(indicatorSentences(view)).toEqual(indicatorSentences(view));
  });
});
