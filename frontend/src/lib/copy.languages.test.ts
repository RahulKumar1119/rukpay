import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { bannedTermsIn } from "../test/bannedTerms";
import { bannedTermsHiIn } from "../test/bannedTermsHi";
import { PBT_RUNS } from "../test/pbt";
import { wordsOf } from "../test/readability";
import {
  agoText,
  addedText,
  allCopyFor,
  COPY,
  DEFAULT_LANGUAGE,
  dictionaryFor,
  getCopyLanguage,
  LANGUAGES,
  pointsText,
  questionProgress,
  setCopyLanguage,
  totalText,
  type Language,
} from "./copy";
import { spokenCountdown } from "./countdown";
import { formatRupees } from "./format";

/** Every leaf of a dictionary: its path and its text, with array positions in the path. */
function leaves(value: unknown, path = ""): [string, string][] {
  if (typeof value === "string") return [[path, value]];
  if (Array.isArray(value)) return value.flatMap((item: unknown, i) => leaves(item, `${path}[${i}]`));
  if (typeof value === "object" && value !== null) {
    return Object.entries(value).flatMap(([key, item]) => leaves(item, path === "" ? key : `${path}.${key}`));
  }
  return [];
}

/** Latin-letter words that a Hindi string may keep, because people read them that way in their apps and messages. */
const LATIN_ALLOWED = new Set(["RukPay", "UPI", "KYC", "CBI", "RBI", "cybercrime.gov.in"]);
/** Strings that are the same in every language: the brand, a number and an address. */
const SAME_IN_EVERY_LANGUAGE = new Set(["RukPay", "1930", "cybercrime.gov.in", "UPI"]);

const OTHER_LANGUAGES = LANGUAGES.filter((info) => info.code !== DEFAULT_LANGUAGE).map((info) => info.code);
const english = leaves(dictionaryFor("en"));

describe("the languages", () => {
  it("lists English first and as the default", () => {
    expect(LANGUAGES[0]?.code).toBe("en");
    expect(DEFAULT_LANGUAGE).toBe("en");
    expect(getCopyLanguage()).toBe("en");
  });

  it("has a dictionary for every listed language, and each name is written in its own language", () => {
    for (const info of LANGUAGES) {
      expect(dictionaryFor(info.code), info.code).toBeDefined();
      expect(info.name.trim(), info.code).not.toBe("");
      expect(info.tag.startsWith(info.code), info.code).toBe(true);
    }
  });

  describe.each(OTHER_LANGUAGES)("%s", (code: Language) => {
    const own = leaves(dictionaryFor(code));

    // The test the issue asks for: a language that lacks a key English has fails.
    it("has exactly the keys English has, in the same shape", () => {
      expect(own.map(([path]) => path)).toEqual(english.map(([path]) => path));
    });

    it("has no empty string", () => {
      expect(own.filter(([, text]) => text.trim() === "").map(([path]) => path)).toEqual([]);
    });

    it("translates every string except the few that are the same everywhere", () => {
      const same = own.filter(([path, text], i) => english[i]?.[1] === text && !SAME_IN_EVERY_LANGUAGE.has(text) && path !== "");
      expect(same.map(([path]) => path)).toEqual([]);
    });

    // Feature: regional-languages, Property: every key is present and not empty, for any key picked
    it("has every key, not empty, for any key picked", () => {
      const dictionary = new Map(own);
      fc.assert(
        fc.property(fc.constantFrom(...english.map(([path]) => path)), (path) => (dictionary.get(path) ?? "").trim() !== ""),
        { numRuns: PBT_RUNS },
      );
    });

    it("keeps 1930 and cybercrime.gov.in exactly", () => {
      const d = dictionaryFor(code);
      expect(d.evidence.helplineNumber).toBe("1930");
      expect(d.evidence.websiteName).toBe("cybercrime.gov.in");
      expect(d.evidence.helplineLabel).toContain("1930");
      expect(d.evidence.websiteLabel).toContain("cybercrime.gov.in");
      expect(d.evidence.summaryMissing).toContain("1930");
      expect(d.userPanel.blockButton).toContain("(1930)");
      expect(d.guardianPanel.veto).toContain("(1930)");
    });

    it("has the gap marker once in each sentence that takes parts, and nowhere else", () => {
      const marked = own.filter(([, text]) => text.includes("{reasons}"));
      expect(marked.map(([path]) => path).sort()).toEqual([
        "serverText.reasonShape.locked",
        "serverText.reasonShape.locked_from_check",
        "serverText.reasonShape.reality_check",
      ]);
      for (const [path, text] of marked) expect(text.split("{reasons}").length, path).toBe(2);
    });

    it("keeps the three reality-check questions and the three recipient questions", () => {
      const d = dictionaryFor(code);
      expect(d.realityCheck.questions).toHaveLength(3);
      expect(d.verification.questions).toHaveLength(3);
    });

    it("writes no Latin word except the few that are read that way", () => {
      const problems = own.flatMap(([path, text]) =>
        (text.replaceAll("{reasons}", "").match(/[A-Za-z][A-Za-z.]*/g) ?? []).filter((word) => !LATIN_ALLOWED.has(word)).map((word) => `${path}: ${word}`),
      );
      expect(problems).toEqual([]);
    });

    it("has no sentence over 30 words", () => {
      const long = own.filter(([, text]) => text.split(/[।.?!…]+/).some((sentence) => wordsOf(sentence).length > 30));
      expect(long.map(([path]) => path)).toEqual([]);
    });
  });

  describe("the banned-terms check, per language", () => {
    it("English: no string, and no text builder output, holds a banned term", () => {
      for (const text of allCopyFor("en")) expect(bannedTermsIn(text), text).toEqual([]);
    });

    it("Hindi: no string, and no text builder output, holds a banned term", () => {
      for (const text of allCopyFor("hi")) expect(bannedTermsHiIn(text), text).toEqual([]);
    });

    it("finds a banned Hindi phrase when there is one", () => {
      expect(bannedTermsHiIn("आपका खाता ब्लॉक हो जाएगा")).not.toEqual([]);
      expect(bannedTermsHiIn("सुरक्षा उल्लंघन हुआ")).not.toEqual([]);
      expect(bannedTermsHiIn("हम इसे सुरक्षित रख रहे हैं।")).toEqual([]);
    });
  });

  describe("the text builders follow the language", () => {
    it("builds Hindi time, points, progress and countdown text, and English again after", () => {
      try {
        setCopyLanguage("hi");
        expect(agoText(2)).toBe("2 घंटे पहले");
        expect(agoText(1)).toBe("1 घंटा पहले");
        expect(agoText(0)).toBe("1 घंटे से कम पहले");
        expect(addedText(3)).toBe("जोड़ा गया: 3 घंटे पहले");
        expect(pointsText(20)).toBe("+20 अंक");
        expect(totalText(90)).toBe("कुल: 90 अंक");
        expect(questionProgress(2)).toBe("सवाल 2 / 3");
        expect(spokenCountdown(845)).toBe("14 मिनट और 5 सेकंड");
        expect(formatRupees(85000)).toBe("₹85,000");
      } finally {
        setCopyLanguage("en");
      }
      expect(agoText(2)).toBe("2 hours ago");
      expect(questionProgress(2)).toBe("Question 2 of 3");
      expect(spokenCountdown(845)).toBe("14 minutes and 5 seconds");
      expect(COPY.app.tagline).toBe("Pause before you pay.");
    });

    it("reads COPY from the language that is set now, group by group", () => {
      try {
        setCopyLanguage("hi");
        expect(COPY.app.tagline).toBe(dictionaryFor("hi").app.tagline);
        expect(COPY.simulationNotice).toBe(dictionaryFor("hi").simulationNotice);
        expect(COPY.notices.LINK_INVALID).toBe(dictionaryFor("hi").notices.LINK_INVALID);
      } finally {
        setCopyLanguage("en");
      }
      expect(COPY.simulationNotice).toBe(dictionaryFor("en").simulationNotice);
    });
  });
});
