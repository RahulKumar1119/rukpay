import fc from "fast-check";
import { describe, expect, it } from "vitest";

import { PBT_RUNS } from "../test/pbt";
import { modelWhole as model } from "../test/wholeNumberModel";
import { checkValues, MAX_SAFE, parseWholeNumber } from "./scenario";

const MIN = fc.constantFrom<0 | 1>(0, 1);
const spaces = fc.integer({ min: 0, max: 4 }).map((n) => " ".repeat(n));
const zeros = fc.integer({ min: 0, max: 6 }).map((n) => "0".repeat(n));

/** The decimal text of `n`, with leading zeros and spaces around it. */
const dressed = (n: bigint): fc.Arbitrary<string> =>
  fc.tuple(spaces, zeros, spaces).map(([before, lead, after]) => `${before}${lead}${n.toString()}${after}`);

/** A whole number from 0 to 2^53 - 1, dressed. */
const inRange: fc.Arbitrary<string> = fc.bigInt({ min: 0n, max: MAX_SAFE }).chain(dressed);
/** A number just under, at and over the top, dressed. */
const nearTop: fc.Arbitrary<string> = fc
  .integer({ min: -3, max: 3 })
  .chain((delta) => dressed(MAX_SAFE + BigInt(delta)));
/** A number above 2^53 - 1 with up to 500 digits. */
const tooBig: fc.Arbitrary<string> = fc.bigInt({ min: MAX_SAFE + 1n, max: 10n ** 500n }).chain(dressed);
/** 400 or more significant digits: always out of range. */
const longBig: fc.Arbitrary<string> = fc.stringMatching(/^[1-9][0-9]{399,520}$/);
/** 400 or more leading zeros before a small number: always in range. */
const longZeros: fc.Arbitrary<string> = fc
  .tuple(fc.integer({ min: 400, max: 600 }), fc.bigInt({ min: 0n, max: 99_999n }))
  .map(([n, v]) => "0".repeat(n) + v.toString());
const longDigits: fc.Arbitrary<string> = fc.oneof(longBig, longZeros);

const KNOWN: string[] = [
  "", " ", "   ", "0", "00", "1", "01", " 1 ", "  1  ", "1 2", "1  2", "1_000", "1,000", "1.000", "1e3", "1E3", "+1", "-1", "-0", "+0", "1.0", ".5", "5.", "1/2",
  "١٢٣", "１２３", "\t1", "1\t", "\u00a01", "1\u00a0", "\u20071", "1\n", "\n1", "1\r", "0x10", "0b1", "Infinity", "NaN", "1n", "abc", "12abc", "٣",
  "9007199254740990", "9007199254740991", "9007199254740992", "9007199254740993", "09007199254740991", "009007199254740992", "18014398509481984",
  "99999999999999999999", `${"9".repeat(400)}`, `${"0".repeat(400)}7`, `${"0".repeat(400)}`,
];

/** Text that holds a character outside 0 to 9 and U+0020, or a space between digits. */
const NOT_A_WHOLE_NUMBER_PIECES = ["+", "-", ".", ",", "_", "e", "E", "x", "a", "z", "\t", "\u00a0", "\u2007", "\n", "\r", "٣", "１", "/", " "];
const spoiled: fc.Arbitrary<string> = fc
  .tuple(fc.bigInt({ min: 10n, max: 10n ** 20n }).map(String), fc.constantFrom(...NOT_A_WHOLE_NUMBER_PIECES), fc.nat(), spaces, spaces)
  .map(([digits, bad, at, before, after]) => {
    // Put the bad character strictly inside the digits, so it is never trimmed. Another place is tried below.
    const cut = 1 + (at % (digits.length - 1));
    return `${before}${digits.slice(0, cut)}${bad}${digits.slice(cut)}${after}`;
  });

const anyText: fc.Arbitrary<string> = fc.oneof(
  fc.constantFrom(...KNOWN),
  inRange,
  nearTop,
  tooBig,
  longDigits,
  spoiled,
  fc.string({ unit: fc.constantFrom(..."0123456789  +-.,eE_\t\u00a0\n١abc") , maxLength: 24 }),
  fc.string({ unit: "binary", maxLength: 30 }),
  fc.string({ unit: "grapheme", maxLength: 30 }),
);

describe("whole-number parsing properties", () => {
  // Feature: risk-intelligence, Property 30: Whole-number parsing is exact
  // Validates: Requirements 5.2, 5.3, 5.6, 5.11, 5.13
  it("Property 30: parseWholeNumber agrees with an independent model for any text and either minimum, and never throws", () => {
    fc.assert(
      fc.property(anyText, MIN, (text, min) => {
        expect(parseWholeNumber(text, BigInt(min))).toBe(model(text, min));
      }),
      { numRuns: PBT_RUNS },
    );
  });

  // Feature: risk-intelligence, Property 30: Whole-number parsing is exact
  // Validates: Requirements 5.11
  it("Property 30: every whole number from 0 to 9007199254740991 is read exactly, with leading zeros and outer spaces ignored", () => {
    fc.assert(
      fc.property(fc.bigInt({ min: 0n, max: MAX_SAFE }), spaces, zeros, spaces, (n, before, lead, after) => {
        const got = parseWholeNumber(`${before}${lead}${n.toString()}${after}`, 0n);
        expect(got).not.toBeNull();
        expect(BigInt(got as number)).toBe(n);
        expect(Number.isSafeInteger(got)).toBe(true);
      }),
      { numRuns: PBT_RUNS },
    );
  });

  // Feature: risk-intelligence, Property 30: Whole-number parsing is exact
  // Validates: Requirements 5.2, 5.11
  it("Property 30: a value above 9007199254740991 is out of range however many digits it has", () => {
    fc.assert(
      fc.property(fc.oneof(tooBig, longBig, nearTop.filter((text) => model(text, 0) === null)), MIN, (text, min) => {
        expect(parseWholeNumber(text, BigInt(min))).toBeNull();
      }),
      { numRuns: PBT_RUNS },
    );
  });

  // Feature: risk-intelligence, Property 30: Whole-number parsing is exact
  // Validates: Requirements 5.2, 5.3, 5.11
  it("Property 30: a sign, a point, an exponent, a separator, a letter, a tab, a no-break space or a space between digits makes the text invalid", () => {
    fc.assert(
      fc.property(spoiled, MIN, (text, min) => {
        expect(parseWholeNumber(text, BigInt(min))).toBeNull();
      }),
      { numRuns: PBT_RUNS },
    );
  });

  // Feature: risk-intelligence, Property 30: Whole-number parsing is exact
  // Validates: Requirements 5.11
  it("Property 30: only the space character is removed from the ends, so any other whitespace there makes the text invalid", () => {
    const edge = fc.constantFrom("\t", "\n", "\r", "\u00a0", "\u2003", "\u3000", "\ufeff", "\v", "\f");
    fc.assert(
      fc.property(fc.bigInt({ min: 0n, max: MAX_SAFE }).map(String), edge, spaces, spaces, fc.boolean(), (digits, other, before, after, atStart) => {
        const text = atStart ? `${before}${other}${digits}${after}` : `${before}${digits}${other}${after}`;
        expect(parseWholeNumber(text, 0n)).toBeNull();
      }),
      { numRuns: PBT_RUNS },
    );
  });

  // Feature: risk-intelligence, Property 30: Whole-number parsing is exact
  // Validates: Requirements 5.2, 5.3, 5.11
  it("Property 30: a value under the minimum is invalid and the minimum itself is valid", () => {
    expect(parseWholeNumber("0", 1n)).toBeNull();
    expect(parseWholeNumber("000", 1n)).toBeNull();
    expect(parseWholeNumber("1", 1n)).toBe(1);
    expect(parseWholeNumber("0", 0n)).toBe(0);
    fc.assert(
      fc.property(fc.bigInt({ min: 0n, max: 1_000n }), fc.bigInt({ min: 0n, max: 1_000n }), (value, min) => {
        const got = parseWholeNumber(value.toString(), min);
        expect(got).toBe(value >= min ? Number(value) : null);
      }),
      { numRuns: PBT_RUNS },
    );
  });

  // Feature: risk-intelligence, Property 30: Whole-number parsing is exact
  // Validates: Requirements 5.2, 5.3, 5.6
  it("Property 30: checkValues marks exactly the fields the model rejects, with the amount minimum at 1 and the others at 0", () => {
    fc.assert(
      fc.property(anyText, anyText, anyText, fc.boolean(), fc.boolean(), (amount, hours, retries, lateNight, unknownCall) => {
        const bad = checkValues({ amount, hours, retries, lateNight, unknownCall });
        expect(bad.amount === true).toBe(model(amount, 1) === null);
        expect(bad.hours === true).toBe(model(hours, 0) === null);
        expect(bad.retries === true).toBe(model(retries, 0) === null);
        expect(Object.keys(bad).every((key) => ["amount", "hours", "retries"].includes(key))).toBe(true);
      }),
      { numRuns: PBT_RUNS },
    );
  });

  it("Property 30: the named cases of the requirements", () => {
    const amount = (text: string): number | null => parseWholeNumber(text, 1n);
    const other = (text: string): number | null => parseWholeNumber(text, 0n);
    for (const text of ["", "0", "-5", "12.5", "abc", "9007199254740992"]) expect(amount(text), text).toBeNull();
    for (const text of ["", "-1", "1.5", "abc", "9007199254740992"]) expect(other(text), text).toBeNull();
    expect(amount("1")).toBe(1);
    expect(amount("9007199254740991")).toBe(9_007_199_254_740_991);
    expect(other("0")).toBe(0);
    expect(other("9007199254740991")).toBe(9_007_199_254_740_991);
    expect(amount("  0012  ")).toBe(12);
    expect(amount("1 2")).toBeNull();
    expect(amount("1\u00a0")).toBeNull();
    expect(amount("1\t")).toBeNull();
    expect(amount("1e3")).toBeNull();
    expect(amount("1,000")).toBeNull();
    expect(amount("+5")).toBeNull();
    expect(amount("5.0")).toBeNull();
    expect(amount("9".repeat(400))).toBeNull();
    expect(amount(`${"0".repeat(400)}9`)).toBe(9);
    expect(amount("9007199254740991".padStart(500, "0"))).toBe(9_007_199_254_740_991);
    expect(amount("1\n")).toBeNull();
  });
});
