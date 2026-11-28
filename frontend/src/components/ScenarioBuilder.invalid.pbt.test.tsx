import { act, fireEvent } from "@testing-library/react";
import fc from "fast-check";
import { describe, it } from "vitest";
import { COPY } from "../lib/copy";
import { modelValid } from "../test/wholeNumberModel";
import { amountField, evaluateCalls, hoursField, messageOf, openBuilder, retriesField, simulateButton } from "../test/scenarioHarness";

const { scenario } = COPY;
const TEXT = { amount: scenario.amountError, hours: scenario.hoursError, retries: scenario.retriesError } as const;
const FIELDS = { amount: amountField, hours: hoursField, retries: retriesField } as const;

/** Text that is not a whole number in range for the field: any string, digit runs past the top, signs, spaces and decimals. */
const badText = (field: keyof typeof TEXT): fc.Arbitrary<string> =>
  fc
    .oneof(
      fc.string({ unit: "grapheme-ascii", maxLength: 12 }),
      fc.stringMatching(/^[0-9]{16,40}$/),
      fc.stringMatching(/^[-+]?[0-9]{1,6}[.,eE ][0-9]{0,4}$/),
      fc.constantFrom("", " ", "-0", "-1", "0x1F", "１２３", "9007199254740992"),
    )
    .filter((text) => !modelValid(field, text));

/**
 * Property 31, component half: whatever text sits in one number field, when it
 * is not a whole number in range, Simulate sends no request and the calm message
 * is beside that field and no other. Other fields hold valid text.
 */
describe("Property 31 (component half): an invalid number sends nothing and is named beside its field", () => {
  it("holds for any invalid amount, hours or retry text", async () => {
    const { fetchStub } = await openBuilder();
    await fc.assert(
      fc.asyncProperty(
        fc.constantFrom("amount" as const, "hours" as const, "retries" as const).chain((field) => fc.tuple(fc.constant(field), badText(field))),
        async ([field, bad]) => {
          fireEvent.change(amountField(), { target: { value: "500" } });
          fireEvent.change(hoursField(), { target: { value: "6" } });
          fireEvent.change(retriesField(), { target: { value: "0" } });
          fireEvent.change(FIELDS[field](), { target: { value: bad } });
          await act(async () => {
            fireEvent.click(simulateButton());
          });

          for (const name of ["amount", "hours", "retries"] as const) {
            const text = messageOf(name).textContent;
            if (name === field) {
              if (text !== TEXT[name]) throw new Error(`no message beside ${name} for ${JSON.stringify(bad)}`);
            } else if (text !== "") throw new Error(`a message beside ${name} for a bad ${field}`);
          }
          if (evaluateCalls(fetchStub).length !== 0) throw new Error(`a request went out for ${JSON.stringify(bad)}`);
        },
      ),
      { numRuns: 200 },
    );
  }, 120_000);
});
