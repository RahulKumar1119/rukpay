import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { PBT_RUNS } from "../test/pbt";
import {
  BASE_FONT_PX,
  rootPercent,
  SIMPLE_TARGET_PX,
  STANDARD_TARGET_PX,
  targetPixels,
  TEXT_PERCENT,
  type TextSize,
  type ViewSettings,
} from "./viewSettings";

/** The smallest text size in the app is Tailwind's `text-base`, which is 1rem. */
const SMALLEST_TEXT_REM = 1;
/** The smallest text the Simple view allows, in pixels: 125 percent of 16. */
const SIMPLE_MIN_TEXT_PX = 20;

const sizes: fc.Arbitrary<TextSize> = fc.constantFrom<TextSize>("large", "larger");
const settings: fc.Arbitrary<ViewSettings> = fc.record({ simple: fc.boolean(), size: sizes, readAloud: fc.boolean() });

describe("view settings", () => {
  // Feature: senior-friendly-interface, Property: no text in the Simple view is smaller than the larger minimum
  it("never shows text below 20 pixels in the Simple view, whatever the size step", () => {
    fc.assert(
      fc.property(settings, (s) => {
        if (!s.simple) return true;
        return SMALLEST_TEXT_REM * BASE_FONT_PX * (rootPercent(s) / 100) >= SIMPLE_MIN_TEXT_PX;
      }),
      { numRuns: PBT_RUNS },
    );
  });

  it("gives every control at least 56 pixels in the Simple view, and 48 in the Standard view", () => {
    fc.assert(
      fc.property(settings, (s) => {
        const px = targetPixels(rootPercent(s));
        return s.simple ? px >= SIMPLE_TARGET_PX : px >= STANDARD_TARGET_PX;
      }),
      { numRuns: PBT_RUNS },
    );
  });

  it("leaves the Standard view at 100 percent whatever the other settings say", () => {
    fc.assert(
      fc.property(settings, (s) => (s.simple ? true : rootPercent(s) === 100)),
      { numRuns: PBT_RUNS },
    );
  });

  it("offers a 125 and a 150 percent step, the second bigger than the first", () => {
    expect(TEXT_PERCENT.large).toBe(125);
    expect(TEXT_PERCENT.larger).toBe(150);
    expect(TEXT_PERCENT.larger).toBeGreaterThan(TEXT_PERCENT.large);
  });
});

/** Every production source file. A size in pixels does not grow with the root size, so none may be used for text. */
const production = import.meta.glob<string>(["../**/*.{ts,tsx}", "!../test/**", "!../**/*.test.{ts,tsx}"], {
  query: "?raw",
  import: "default",
  eager: true,
});

describe("the text sizes in the source", () => {
  it("sets no text size in pixels and uses no size below text-base, so the Simple view can scale all of it", () => {
    const problems = Object.entries(production).flatMap(([name, source]) =>
      [/\btext-\[\s*\d/.test(source) ? "text-[px]" : "", /\btext-(xs|sm)\b/.test(source) ? "text-xs or text-sm" : ""]
        .filter((rule) => rule !== "")
        .map((rule) => `${name}: ${rule}`),
    );
    expect(problems).toEqual([]);
  });
});
