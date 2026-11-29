import fc from "fast-check";
import { afterEach, describe, expect, it } from "vitest";
import { PBT_RUNS } from "../test/pbt";
import { dictionaryFor, setCopyLanguage } from "./copy";
import { explanationText, reasonText } from "./serverText";

const EN = dictionaryFor("en");
const HI = dictionaryFor("hi");

afterEach(() => setCopyLanguage("en"));

const SHAPES_WITH_A_GAP = ["reality_check", "locked", "locked_from_check"] as const;
const FIXED_SHAPES = ["instant_pass", "check_passed", "approved", "vetoed", "expired", "reconfirmed"] as const;
const PART_CODES = Object.keys(EN.serverText.reasonPart);

describe("the server's sentences, in English", () => {
  it("shows the reason and the explanation line exactly as received", () => {
    expect(reasonText({ reason: "Whatever the server wrote.", reason_code: "locked", reason_parts: ["large_amount"] })).toBe("Whatever the server wrote.");
    expect(explanationText({ reason: "Whatever the server wrote.", code: "amount_top" })).toBe("Whatever the server wrote.");
  });
});

describe("the server's sentences, in Hindi", () => {
  it("builds a reason with one part", () => {
    setCopyLanguage("hi");
    expect(reasonText({ reason: "English.", reason_code: "locked", reason_parts: ["large_amount"] })).toBe(
      "गहरी साँस लें। बड़ी राशि के कारण, RukPay ने इस भुगतान पर 15 मिनट का सुरक्षा विराम लगाया है, ताकि आपको जाँचने का समय मिले।",
    );
  });

  it("joins two parts with और, and three as 'a, b और c'", () => {
    setCopyLanguage("hi");
    const two = reasonText({ reason: "English.", reason_code: "reality_check", reason_parts: ["large_amount", "late_hour"] });
    expect(two).toContain("बड़ी राशि और देर रात का समय के कारण");
    const three = reasonText({ reason: "English.", reason_code: "reality_check", reason_parts: ["large_amount", "new_recipient", "late_hour"] });
    expect(three).toContain("बड़ी राशि, बिल्कुल नया प्राप्तकर्ता और देर रात का समय के कारण");
  });

  it("builds a reason locked by the answers with 'क्योंकि'", () => {
    setCopyLanguage("hi");
    const text = reasonText({ reason: "English.", reason_code: "locked_from_check", reason_parts: ["answer_on_call", "answer_secret"] });
    expect(text).toContain("क्योंकि आप किसी ऐसे व्यक्ति से कॉल पर हैं जो खुद को अधिकारी बताता है और आपसे इस भुगतान को गुप्त रखने को कहा गया,");
  });

  it("gives a fixed reason with no parts", () => {
    setCopyLanguage("hi");
    expect(reasonText({ reason: "English.", reason_code: "approved" })).toBe(HI.serverText.reasonShape.approved);
    expect(reasonText({ reason: "English.", reason_code: "vetoed", reason_parts: [] })).toContain("1930");
  });

  it("translates an explanation line by its code", () => {
    setCopyLanguage("hi");
    expect(explanationText({ reason: "English.", code: "amount_top" })).toBe("यह एक बहुत बड़ा भुगतान है।");
    expect(explanationText({ reason: "English.", code: "pattern_test_then_large" })).toBe(HI.serverText.explanation.pattern_test_then_large);
  });

  describe("falls back to the server's own sentence, and never guesses", () => {
    it.each([
      ["no code", { reason: "English." }],
      ["an unknown code", { reason: "English.", reason_code: "a_new_code", reason_parts: ["large_amount"] }],
      ["a code that is a built-in property name", { reason: "English.", reason_code: "constructor" }],
      ["a gap and no parts", { reason: "English.", reason_code: "locked" }],
      ["a gap and an empty list of parts", { reason: "English.", reason_code: "locked", reason_parts: [] }],
      ["an unknown part", { reason: "English.", reason_code: "locked", reason_parts: ["large_amount", "a_new_part"] }],
      ["a part that is a built-in property name", { reason: "English.", reason_code: "locked", reason_parts: ["toString"] }],
      ["parts for a sentence with no gap", { reason: "English.", reason_code: "approved", reason_parts: ["large_amount"] }],
    ])("a reason with %s", (_name, view) => {
      setCopyLanguage("hi");
      expect(reasonText(view)).toBe("English.");
    });

    it.each([
      ["no code", { reason: "English." }],
      ["an unknown code", { reason: "English.", code: "a_new_code" }],
      ["a code that is a built-in property name", { reason: "English.", code: "constructor" }],
    ])("an explanation line with %s", (_name, item) => {
      setCopyLanguage("hi");
      expect(explanationText(item)).toBe("English.");
    });
  });

  // Feature: regional-languages, Property: any known shape and any known parts give a finished Hindi sentence
  it("never leaves the gap in a finished sentence, and names every part, for any known shape and parts", () => {
    setCopyLanguage("hi");
    fc.assert(
      fc.property(
        fc.constantFrom(...SHAPES_WITH_A_GAP),
        fc.uniqueArray(fc.constantFrom(...PART_CODES), { minLength: 1, maxLength: 8 }),
        (code, parts) => {
          const text = reasonText({ reason: "English.", reason_code: code, reason_parts: parts });
          if (text.includes("{reasons}") || text === "English.") return false;
          const words = HI.serverText.reasonPart as Record<string, string>;
          return parts.every((part) => text.includes(words[part] ?? "\u0000"));
        },
      ),
      { numRuns: PBT_RUNS },
    );
  });
});

describe("the dictionary slots", () => {
  it("has a shape for every code the server sends, and a gap in exactly the three that take parts", () => {
    expect(Object.keys(EN.serverText.reasonShape).sort()).toEqual([...FIXED_SHAPES, ...SHAPES_WITH_A_GAP].sort());
    for (const code of SHAPES_WITH_A_GAP) {
      expect(EN.serverText.reasonShape[code]).toContain("{reasons}");
      expect(HI.serverText.reasonShape[code]).toContain("{reasons}");
    }
    for (const code of FIXED_SHAPES) {
      expect(EN.serverText.reasonShape[code]).not.toContain("{reasons}");
      expect(HI.serverText.reasonShape[code]).not.toContain("{reasons}");
    }
  });

  it("keeps the helpline number in the Hindi cancelled-payment sentence", () => {
    expect(HI.serverText.reasonShape.vetoed).toContain("1930");
  });
});
