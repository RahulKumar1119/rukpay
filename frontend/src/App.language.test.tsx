import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import axe from "axe-core";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { dictionaryFor, setCopyLanguage } from "./lib/copy";
import { HIGH_BUTTON, locked, renderApp, view } from "./test/appHarness";
import { aunt } from "./test/beneficiaryStubs";
import { bannedTermsHiIn } from "./test/bannedTermsHi";

const EN = dictionaryFor("en");
const HI = dictionaryFor("hi");
const html = document.documentElement;

beforeEach(() => {
  html.lang = "en";
});
afterEach(() => {
  setCopyLanguage("en");
  html.lang = "en";
});

const hindi = () => screen.getByRole("button", { name: "हिन्दी" });
const english = () => screen.getByRole("button", { name: "English" });
const hiUserPhone = () => within(screen.getByRole("region", { name: HI.app.userPhoneLabel }));
const hiGuardianPhone = () => within(screen.getByRole("region", { name: HI.app.guardianPhoneLabel }));

/** Every leaf of a dictionary as `[path, text]`. */
function leaves(value: unknown, path = ""): [string, string][] {
  if (typeof value === "string") return [[path, value]];
  if (Array.isArray(value)) return value.flatMap((item: unknown, i) => leaves(item, `${path}[${i}]`));
  if (typeof value === "object" && value !== null) {
    return Object.entries(value).flatMap(([k, item]) => leaves(item, path === "" ? k : `${path}.${k}`));
  }
  return [];
}

/** The English sentences that Hindi replaces: a leaf of at least two words that differs between the two. */
const ENGLISH_SENTENCES = (() => {
  const hi = new Map(leaves(HI));
  return leaves(EN)
    .filter(([path, text]) => text.includes(" ") && hi.get(path) !== text)
    .map(([path, text]) => ({ path, text }));
})();

/** All the text a person or a screen reader can meet on the page now. */
function pageText(): string {
  const attributes = Array.from(document.querySelectorAll("[aria-label], [placeholder], [title]")).flatMap((el) =>
    ["aria-label", "placeholder", "title"].map((name) => el.getAttribute(name) ?? ""),
  );
  return [document.body.textContent ?? "", ...attributes].join("\n");
}

/** Fails when a sentence of the English dictionary is on a page that should be in Hindi. */
function expectNoEnglish(scene: string): void {
  const text = pageText();
  const leaked = ENGLISH_SENTENCES.filter(({ text: sentence }) => text.includes(sentence)).map(({ path }) => path);
  expect(leaked, `${scene}: English text on a Hindi page`).toEqual([]);
}

async function axeProblems(): Promise<string[]> {
  const result = await axe.run(document.body, {
    runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"] },
    rules: { "color-contrast": { enabled: false }, "color-contrast-enhanced": { enabled: false }, "scrollable-region-focusable": { enabled: false } },
  });
  return result.violations.flatMap((v) => v.nodes.map((n) => `${v.id}: ${n.target.join(" ")}`));
}

describe("the language switch", () => {
  it("starts in English and leaves the page's own lang alone", () => {
    renderApp();
    expect(english()).toHaveAttribute("aria-pressed", "true");
    expect(hindi()).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByText(EN.app.tagline)).toBeInTheDocument();
    expect(html.lang).toBe("en");
  });

  it("writes each name in its own language, marked with its own lang, so it is found from either page", () => {
    renderApp();
    expect(hindi()).toHaveAttribute("lang", "hi-IN");
    expect(english()).toHaveAttribute("lang", "en-IN");
  });

  it("switches the whole page to Hindi and back, with no sign-in", async () => {
    const { user } = renderApp();
    await user.click(hindi());
    expect(screen.getByText(HI.app.tagline)).toBeInTheDocument();
    expect(screen.queryByText(EN.app.tagline)).not.toBeInTheDocument();
    expect(html.lang).toBe("hi-IN");
    expect(hindi()).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("group", { name: HI.viewControls.languageGroup })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: HI.presetBar.safeLabel })).toBeInTheDocument();
    expect(screen.getByRole("region", { name: HI.app.userPhoneLabel })).toBeInTheDocument();
    await user.click(english());
    expect(screen.getByText(EN.app.tagline)).toBeInTheDocument();
    expect(html.lang).toBe("en");
  });

  it("keeps the choice in memory only: nothing is stored and the address does not change", async () => {
    const before = window.location.href;
    const { user } = renderApp();
    await user.click(hindi());
    expect(window.location.href).toBe(before);
    expect(document.cookie).toBe("");
    expect(window.localStorage.length).toBe(0);
    expect(window.sessionStorage.length).toBe(0);
  });

  it("is reachable by keyboard", async () => {
    const { user } = renderApp();
    hindi().focus();
    await user.keyboard("{Enter}");
    expect(screen.getByText(HI.app.tagline)).toBeInTheDocument();
  });

  it("keeps the vault on screen when the language changes, and shows its state in the new language", async () => {
    const { user, fetchStub } = renderApp();
    fetchStub.respond(200, locked());
    await user.click(screen.getByRole("button", { name: HIGH_BUTTON }));
    await within(screen.getByRole("region", { name: EN.app.userPhoneLabel })).findByRole("timer");
    await user.click(hindi());
    expect(hiUserPhone().getByText(HI.userPanel.status.LOCKED)).toBeInTheDocument();
    expect(hiUserPhone().getByRole("timer")).toHaveAccessibleName(/बचा हुआ समय: \d+ मिनट/);
  });

  it("keeps the Simple view and the Listen button, and speaks in Hindi", async () => {
    const spoken: { text: string; lang: string }[] = [];
    class Utterance {
      lang = "";
      rate = 1;
      constructor(readonly text: string) {}
    }
    const synth = { cancel: () => undefined, speak: (u: Utterance) => spoken.push({ text: u.text, lang: u.lang }) };
    Object.defineProperty(window, "speechSynthesis", { value: synth, configurable: true });
    Object.defineProperty(window, "SpeechSynthesisUtterance", { value: Utterance, configurable: true });
    try {
      const { user } = renderApp();
      await user.click(screen.getByRole("button", { name: "Simple view" }));
      await user.click(screen.getByRole("button", { name: "Read aloud" }));
      await user.click(hindi());
      expect(screen.getByRole("button", { name: HI.viewControls.simple })).toHaveAttribute("aria-pressed", "true");
      expect(screen.getByRole("button", { name: HI.viewControls.readAloud })).toHaveAttribute("aria-pressed", "true");
      await user.click(hiUserPhone().getByRole("button", { name: HI.viewControls.listen }));
      expect(spoken).toEqual([{ text: HI.userPanel.status.PROMPT, lang: "hi-IN" }]);
    } finally {
      Reflect.deleteProperty(window, "speechSynthesis");
      Reflect.deleteProperty(window, "SpeechSynthesisUtterance");
    }
  });
});

describe("the page in Hindi, through the vault states", () => {
  const SCENES: [string, (app: ReturnType<typeof renderApp>) => Promise<unknown>][] = [
    ["nothing chosen yet", async () => hiUserPhone().getByText(HI.userPanel.prompt)],
    [
      "INSTANT_PASS",
      async (app) => {
        app.fetchStub.respond(200, view("INSTANT_PASS"));
        fireEvent.click(screen.getByRole("button", { name: HI.presetBar.safeLabel }));
        await hiUserPhone().findByText(HI.userPanel.status.SENT);
        expect(hiUserPhone().getByText(HI.userPanel.sentMessage)).toBeInTheDocument();
      },
    ],
    [
      "REALITY_CHECK",
      async (app) => {
        // The server writes the reason in English. It is shown as received, so the test gives it words that are not in the dictionary.
        app.fetchStub.respond(200, view("REALITY_CHECK", { reason: "Reason sent by the server." }));
        fireEvent.click(screen.getByRole("button", { name: HI.presetBar.mediumLabel }));
        const dialog = await screen.findByRole("dialog");
        expect(dialog).toHaveAccessibleName(HI.realityCheck.title);
        expect(within(dialog).getByText(HI.realityCheck.questions[0])).toBeInTheDocument();
        expect(within(dialog).getByText("सवाल 1 / 3")).toBeInTheDocument();
        expect(within(dialog).getByRole("button", { name: HI.realityCheck.yes })).toBeInTheDocument();
      },
    ],
    [
      "LOCKED_15M",
      async (app) => {
        app.fetchStub.respond(200, locked());
        fireEvent.click(screen.getByRole("button", { name: HI.presetBar.highLabel }));
        await hiUserPhone().findByRole("timer");
        expect(hiUserPhone().getByText(HI.vaultCard.pauseMessage)).toBeInTheDocument();
        expect(hiUserPhone().getByRole("button", { name: HI.userPanel.blockButton })).toBeInTheDocument();
        expect(hiGuardianPhone().getByRole("button", { name: HI.guardianPanel.veto })).toBeInTheDocument();
        expect(hiGuardianPhone().getByRole("button", { name: HI.guardianPanel.approve })).toBeInTheDocument();
        expect(hiGuardianPhone().getByText("₹85,000", { exact: false })).toBeInTheDocument();
      },
    ],
    [
      "GUARDIAN_APPROVED",
      async (app) => {
        app.fetchStub.respond(200, view("GUARDIAN_APPROVED", { settled: true }));
        fireEvent.click(screen.getByRole("button", { name: HI.presetBar.safeLabel }));
        await hiUserPhone().findByText(HI.userPanel.status.RELEASED);
        expect(hiGuardianPhone().getByText(HI.guardianPanel.approvedTitle)).toBeInTheDocument();
      },
    ],
    [
      "VETOED",
      async (app) => {
        app.fetchStub.respond(200, view("VETOED", { evidence_summary: "Summary." }));
        fireEvent.click(screen.getByRole("button", { name: HI.presetBar.safeLabel }));
        await hiUserPhone().findByText(HI.evidence.title);
        expect(hiUserPhone().getByText(HI.evidence.cancelled)).toBeInTheDocument();
        expect(hiUserPhone().getByRole("link", { name: HI.evidence.helplineLabel })).toHaveAttribute("href", "tel:1930");
        expect(hiUserPhone().getByRole("link", { name: HI.evidence.websiteLabel })).toHaveAttribute("href", "https://cybercrime.gov.in");
        expect(hiUserPhone().getByRole("button", { name: HI.evidence.copyButton })).toBeInTheDocument();
      },
    ],
    [
      "EXPIRED, final check",
      async (app) => {
        app.fetchStub.respond(200, view("EXPIRED", { reconfirm_required: true }));
        fireEvent.click(screen.getByRole("button", { name: HI.presetBar.safeLabel }));
        await hiUserPhone().findByText(HI.userPanel.status.RECONFIRM);
        expect(hiUserPhone().getByText(HI.userPanel.reconfirmMessage)).toBeInTheDocument();
        expect(hiUserPhone().getByRole("button", { name: HI.userPanel.reconfirmYes })).toBeInTheDocument();
      },
    ],
    [
      "the custom payment screen",
      async (app) => {
        app.fetchStub.respond(200, []);
        fireEvent.click(hiUserPhone().getByRole("button", { name: HI.phoneNav.custom }));
        await hiUserPhone().findByText(HI.scenario.savedEmpty);
        expect(hiUserPhone().getByLabelText(HI.scenario.amountLabel)).toBeInTheDocument();
        expect(hiUserPhone().getByRole("button", { name: HI.scenario.simulate })).toBeInTheDocument();
        expect(hiUserPhone().getByRole("button", { name: HI.scenario.digitalLabel })).toBeInTheDocument();
        expect(hiUserPhone().getByText(HI.simulationNotice)).toBeInTheDocument();
      },
    ],
    [
      "the saved recipients screen",
      async (app) => {
        app.fetchStub.respond(200, [aunt()]);
        fireEvent.click(hiUserPhone().getByRole("button", { name: HI.phoneNav.saved }));
        await hiUserPhone().findByText("Aunt");
        expect(hiUserPhone().getByRole("button", { name: HI.beneficiary.trust })).toBeInTheDocument();
        expect(hiUserPhone().getByRole("button", { name: HI.beneficiary.check })).toBeInTheDocument();
      },
    ],
  ];

  for (const [name, setup] of SCENES) {
    it(`shows ${name} in Hindi only, with no English sentence from the dictionary and no banned term`, async () => {
      const app = renderApp();
      await app.user.click(hindi());
      await setup(app);
      expectNoEnglish(name);
      expect(bannedTermsHiIn(pageText())).toEqual([]);
    });

    it(`passes the accessibility scan on ${name} in Hindi, and every control is at least 48 pixels by class`, async () => {
      const app = renderApp();
      await app.user.click(hindi());
      await setup(app);
      expect(await axeProblems()).toEqual([]);
      for (const control of Array.from(document.querySelectorAll<HTMLElement>("button, a[href]"))) {
        expect(control, `${name}: ${control.textContent?.trim()}`).toHaveClass("min-h-12");
        expect(control, `${name}: ${control.textContent?.trim()}`).toHaveClass("min-w-12");
      }
      for (const icon of Array.from(document.querySelectorAll("svg"))) expect(icon.getAttribute("aria-hidden")).toBe("true");
      cleanup();
    });
  }

  describe("the server's own sentences", () => {
    const REASON = "Take a breath. Because of a large amount and the late hour, RukPay has placed a 15-minute safety pause on this payment so you have space to verify.";
    const coded = () =>
      locked({
        reason: REASON,
        reason_code: "locked",
        reason_parts: ["large_amount", "late_hour"],
        explanation: [
          { signal: "amount", points: 35, reason: "This is a very large payment.", code: "amount_top" },
          { signal: "late_night", points: 10, reason: "The payment is being made late at night.", code: "late_night" },
        ],
      });

    it("shows the reason and the explanation in Hindi, built from their codes", async () => {
      const app = renderApp();
      await app.user.click(hindi());
      app.fetchStub.respond(200, coded());
      fireEvent.click(screen.getByRole("button", { name: HI.presetBar.highLabel }));
      await hiUserPhone().findByRole("timer");
      const sentence = "गहरी साँस लें। बड़ी राशि और देर रात का समय के कारण, RukPay ने इस भुगतान पर 15 मिनट का सुरक्षा विराम लगाया है, ताकि आपको जाँचने का समय मिले।";
      expect(hiUserPhone().getByText(sentence)).toBeInTheDocument();
      expect(hiGuardianPhone().getByText(sentence)).toBeInTheDocument();
      expect(hiUserPhone().getByText("यह एक बहुत बड़ा भुगतान है।")).toBeInTheDocument();
      expect(hiUserPhone().getByText("यह भुगतान देर रात किया जा रहा है।")).toBeInTheDocument();
      expect(hiGuardianPhone().getByText("यह एक बहुत बड़ा भुगतान है।")).toBeInTheDocument();
      const text = pageText();
      expect(text).not.toContain(REASON);
      expect(text).not.toContain("This is a very large payment.");
      expect(text).not.toContain("The payment is being made late at night.");
      expect(await axeProblems()).toEqual([]);
    });

    it("follows a switch of language while the vault stays on screen", async () => {
      const app = renderApp();
      app.fetchStub.respond(200, coded());
      fireEvent.click(screen.getByRole("button", { name: HIGH_BUTTON }));
      const phone = within(screen.getByRole("region", { name: EN.app.userPhoneLabel }));
      await phone.findByRole("timer");
      expect(phone.getByText(REASON)).toBeInTheDocument();
      await app.user.click(hindi());
      expect(hiUserPhone().queryByText(REASON)).not.toBeInTheDocument();
      expect(hiUserPhone().getByText(/^गहरी साँस लें। बड़ी राशि और देर रात का समय के कारण/)).toBeInTheDocument();
      await app.user.click(english());
      expect(within(screen.getByRole("region", { name: EN.app.userPhoneLabel })).getByText(REASON)).toBeInTheDocument();
    });

    it("shows the server's own English sentence when it sent no code, and nothing breaks", async () => {
      const app = renderApp();
      await app.user.click(hindi());
      app.fetchStub.respond(200, locked({ reason: REASON, explanation: [{ signal: "amount", points: 35, reason: "This is a very large payment." }] }));
      fireEvent.click(screen.getByRole("button", { name: HI.presetBar.highLabel }));
      await hiUserPhone().findByRole("timer");
      expect(hiUserPhone().getByText(REASON)).toBeInTheDocument();
      expect(hiUserPhone().getByText("This is a very large payment.")).toBeInTheDocument();
      expect(hiUserPhone().getByText("+35 अंक")).toBeInTheDocument();
    });

    it("translates the sentence of every state that carries a code", async () => {
      const cases: [string, ReturnType<typeof view>, string][] = [
        ["INSTANT_PASS", view("INSTANT_PASS", { reason: "English.", reason_code: "instant_pass" }), HI.serverText.reasonShape.instant_pass],
        ["GUARDIAN_APPROVED", view("GUARDIAN_APPROVED", { settled: true, reason: "English.", reason_code: "approved" }), HI.serverText.reasonShape.approved],
        ["EXPIRED", view("EXPIRED", { reconfirm_required: true, reason: "English.", reason_code: "expired" }), HI.serverText.reasonShape.expired],
      ];
      for (const [name, fixture, sentence] of cases) {
        const app = renderApp();
        await app.user.click(hindi());
        app.fetchStub.respond(200, fixture);
        fireEvent.click(screen.getByRole("button", { name: HI.presetBar.safeLabel }));
        await hiUserPhone().findByText(sentence);
        expect(pageText(), name).not.toContain("English.");
        cleanup();
      }
    });
  });

  it("shows red only on the two Block & Report buttons, in Hindi", async () => {
    const app = renderApp();
    await app.user.click(hindi());
    app.fetchStub.respond(200, locked());
    fireEvent.click(screen.getByRole("button", { name: HI.presetBar.highLabel }));
    await hiUserPhone().findByRole("timer");
    const red = Array.from(document.querySelectorAll<HTMLElement>("[class]")).filter((el) =>
      /\b(bg|text|border)-(veto-red|red-\d{2,3})\b/.test(el.className),
    );
    expect(red.map((el) => el.textContent?.trim())).toEqual([HI.userPanel.blockButton, HI.guardianPanel.veto]);
    await waitFor(() => expect(red.every((el) => el.tagName === "BUTTON")).toBe(true));
  });
});
