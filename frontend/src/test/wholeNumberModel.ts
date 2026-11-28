/**
 * An independent model of Requirement 5.11 for the tests of the custom payment
 * form. It shares no code with `lib/scenario.ts` and uses no BigInt: it removes
 * U+0020 from both ends, asks for ASCII digits only, drops leading zeros and
 * compares the digit string with "9007199254740991" by length and then by text.
 * Test only.
 */
const TOP = "9007199254740991";

/** The number `text` stands for, or `null` when it is not a whole number from `min` to 9007199254740991. */
export function modelWhole(text: string, min: 0 | 1): number | null {
  const trimmed = text.replace(/^ +/, "").replace(/ +$/, "");
  if (trimmed === "") return null;
  for (const ch of trimmed) if (ch < "0" || ch > "9") return null;
  const stripped = trimmed.replace(/^0+/, "");
  const digits = stripped === "" ? "0" : stripped;
  if (digits.length > TOP.length || (digits.length === TOP.length && digits > TOP)) return null;
  const value = Number(digits); // exact: at most 2^53 - 1
  return value < min ? null : value;
}

/** The lowest value each number field of the form accepts. */
export const MODEL_MINIMUM = { amount: 1, hours: 0, retries: 0 } as const;

/** True when `text` is a valid value for the field. */
export function modelValid(field: keyof typeof MODEL_MINIMUM, text: string): boolean {
  return modelWhole(text, MODEL_MINIMUM[field]) !== null;
}
