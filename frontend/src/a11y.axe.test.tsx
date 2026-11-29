/**
 * An automated accessibility scan with axe-core, on the screens a person can
 * reach, in the Standard view and in the Simple view at both text sizes.
 *
 * jsdom has no layout and no stylesheet, so axe cannot measure color contrast
 * or hidden-by-layout text here. Contrast is covered by the class-based checks in
 * `test/smoke.test.ts` and by the measurements in the real browser. Every other
 * axe rule runs, including names, roles, labels, landmarks, headings, ARIA use,
 * focus order hints and duplicate ids.
 */
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import axe from "axe-core";
import { describe, expect, it } from "vitest";
import { aunt } from "./test/beneficiaryStubs";
import { HIGH_BUTTON, locked, MEDIUM_BUTTON, presetButton, renderApp, userPhone, view } from "./test/appHarness";

type Harness = ReturnType<typeof renderApp>;

/** The rules that need a real layout engine. */
const NEEDS_LAYOUT = ["color-contrast", "color-contrast-enhanced", "scrollable-region-focusable"];

/** Runs axe over the page and returns a readable line for each problem. */
async function problems(): Promise<string[]> {
  const result = await axe.run(document.body, {
    runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"] },
    rules: Object.fromEntries(NEEDS_LAYOUT.map((id) => [id, { enabled: false }])),
  });
  return result.violations.flatMap((v) => v.nodes.map((n) => `${v.id}: ${n.target.join(" ")} :: ${v.help}`));
}

async function simple(app: Harness, size: "Large text" | "Largest text") {
  fireEvent.click(screen.getByRole("button", { name: "Simple view" }));
  fireEvent.click(screen.getByRole("button", { name: size }));
  await waitFor(() => expect(app.user).toBeDefined());
}

/** Starts a payment and waits for the first answer to show. */
async function start(app: Harness, button: string, body: ReturnType<typeof view>, ready: () => Promise<unknown>) {
  app.fetchStub.respond(200, body);
  fireEvent.click(presetButton(button));
  await ready();
}

const SCENES: [string, (app: Harness) => Promise<unknown>][] = [
  ["nothing chosen yet", async () => undefined],
  ["a safe payment", (app) => start(app, "Safe daily payment", view("INSTANT_PASS"), () => userPhone().findByText("Payment sent"))],
  [
    "the reality check",
    (app) => start(app, MEDIUM_BUTTON, view("REALITY_CHECK"), () => screen.findByRole("dialog")),
  ],
  ["a locked payment", (app) => start(app, HIGH_BUTTON, locked(), () => userPhone().findByRole("timer"))],
  [
    "a cancelled payment",
    (app) =>
      start(app, HIGH_BUTTON, view("VETOED", { evidence_summary: "RukPay stopped this payment." }), () =>
        userPhone().findByText("This payment was stopped"),
      ),
  ],
  [
    "the custom payment screen",
    async (app) => {
      app.fetchStub.respond(200, []);
      fireEvent.click(userPhone().getByRole("button", { name: "Custom payment" }));
      await userPhone().findByText("No recipients are saved yet.");
    },
  ],
  [
    "the saved recipients screen",
    async (app) => {
      app.fetchStub.respond(200, [aunt()]);
      fireEvent.click(userPhone().getByRole("button", { name: "Saved recipients" }));
      await userPhone().findByText("Aunt");
    },
  ],
];

describe("accessibility scan (axe-core)", () => {
  for (const mode of ["Standard view", "Large text", "Largest text"] as const) {
    describe(mode, () => {
      for (const [name, setup] of SCENES) {
        it(`finds no problem on ${name}`, async () => {
          const app = renderApp();
          if (mode !== "Standard view") await simple(app, mode);
          await setup(app);
          expect(await problems()).toEqual([]);
          cleanup();
        });
      }
    });
  }

  it("finds a problem when there is one, so the scan is not empty", async () => {
    renderApp();
    document.body.insertAdjacentHTML("beforeend", '<button type="button"></button><img src="x.png">');
    const found = await problems();
    expect(found.some((line) => line.startsWith("button-name"))).toBe(true);
    expect(found.some((line) => line.startsWith("image-alt"))).toBe(true);
  });
});
