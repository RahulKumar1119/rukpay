import { act, fireEvent } from "@testing-library/react";
import fc from "fast-check";
import { describe, expect, it, vi } from "vitest";
import { COPY } from "../lib/copy";
import { maskerFor, type IdentifierKind } from "../lib/beneficiaries";
import { userPhone } from "../test/appHarness";
import { BENEFICIARIES_URL, callsTo, makeBeneficiary, openManager } from "../test/beneficiaryStubs";

const { beneficiary: text } = COPY;
const KIND_NAME: Record<IdentifierKind, string> = { account: text.kindAccount, upi: text.kindUpi, phone: text.kindPhone };
const REDACTED = "[REDACTED]";

/** Raw identifiers of each kind, plus text that cannot be masked. The text is unlikely to occur anywhere in the page by chance. */
const raw = fc.oneof(
  fc.stringMatching(/^[0-9]{5,16}$/),
  fc.tuple(fc.stringMatching(/^[a-z]{2,10}$/), fc.stringMatching(/^[a-z]{3,8}$/)).map(([name, bank]) => `${name}.k@${bank}`),
  fc.stringMatching(/^[a-z]{6,12}$/),
  fc.stringMatching(/^[0-9]{1,3}$/),
);

/**
 * Property 36: a raw identifier is masked at the boundary and kept nowhere.
 * Whatever is typed, the body holds the mask of it, the raw text is in no body,
 * page text, field value or console call, and the field is cleared.
 */
describe("Property 36: a raw identifier is masked at the boundary and kept nowhere", () => {
  it("holds for any text of any kind", async () => {
    const spies = (["log", "info", "warn", "error", "debug"] as const).map((name) => vi.spyOn(console, name));
    const { fetchStub } = await openManager();
    expect(fetchStub.calls.length).toBeGreaterThan(0);
    await fc.assert(
      fc.asyncProperty(fc.constantFrom<IdentifierKind>("account", "upi", "phone"), raw, async (kind, text0) => {
        const masked = maskerFor(kind)(text0);
        fc.pre(masked === REDACTED || !masked.includes(text0));
        const before = callsTo(fetchStub.calls, BENEFICIARIES_URL, "POST").length;
        const placesNow = () => {
          const inputs = Array.from(document.querySelectorAll("input")).map((input) => (input as HTMLInputElement).value);
          return [JSON.stringify(fetchStub.calls), document.body.innerHTML, ...inputs, ...spies.map((s) => JSON.stringify(s.mock.calls))];
        };
        // Short text can be in the page for other reasons. Only text that is not there yet can prove a leak.
        const alreadyThere = placesNow().some((place) => place.includes(text0));
        if (masked !== REDACTED) fetchStub.respond(201, makeBeneficiary({ identifier_masked: masked }));
        fireEvent.click(userPhone().getByRole("radio", { name: KIND_NAME[kind] }));
        const field = userPhone().getByLabelText(/Account number|UPI id|Phone number/) as HTMLInputElement;
        fireEvent.change(field, { target: { value: text0 } });
        await act(async () => {
          fireEvent.click(userPhone().getByRole("button", { name: text.add }));
          await new Promise((resolve) => setTimeout(resolve, 0));
        });

        const posts = callsTo(fetchStub.calls, BENEFICIARIES_URL, "POST");
        if (masked === REDACTED) {
          expect(posts.length).toBe(before);
        } else {
          expect(posts.length).toBe(before + 1);
          expect((posts[posts.length - 1]?.body as { identifier_masked: string }).identifier_masked).toBe(masked);
        }
        if (!alreadyThere) for (const place of placesNow()) expect(place.includes(text0)).toBe(false);
        expect(field.value).toBe("");
        expect(localStorage.length + sessionStorage.length).toBe(0);
      }),
      { numRuns: 100 },
    );
  }, 120_000);
});
