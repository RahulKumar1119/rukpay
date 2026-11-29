import { act, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  HIGH_BUTTON,
  locked,
  MEDIUM_BUTTON,
  presetButton,
  renderApp,
  userPhone,
  view,
} from "./test/appHarness";

const html = document.documentElement;
const simpleSwitch = () => screen.getByRole("button", { name: "Simple view" });

afterEach(() => {
  vi.unstubAllGlobals();
});

/** A speech synthesis that records what it was asked to say. */
function stubSpeech() {
  const spoken: string[] = [];
  class Utterance {
    lang = "";
    rate = 1;
    constructor(readonly text: string) {}
  }
  const synth = {
    cancel: vi.fn(),
    speak: vi.fn((utterance: Utterance) => spoken.push(utterance.text)),
  };
  vi.stubGlobal("SpeechSynthesisUtterance", Utterance);
  vi.stubGlobal("speechSynthesis", synth);
  Object.defineProperty(window, "speechSynthesis", { value: synth, configurable: true });
  return { spoken, synth };
}

describe("the Simple view", () => {
  describe("the switch", () => {
    it("starts in the Standard view, which is the page as it was", () => {
      renderApp();
      expect(simpleSwitch()).toHaveAttribute("aria-pressed", "false");
      expect(html).not.toHaveAttribute("data-view");
      expect(html.style.fontSize).toBe("");
      expect(screen.queryByRole("button", { name: "Large text" })).not.toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Read aloud" })).not.toBeInTheDocument();
      expect(screen.queryByRole("navigation", { name: "Choose a phone" })).not.toBeInTheDocument();
      // Both phones show side by side.
      expect(screen.getByRole("region", { name: "Your phone" })).toBeVisible();
      expect(screen.getByRole("region", { name: "Family guardian's phone" })).toBeVisible();
    });

    it("needs no sign-in, and scales the text to 125 percent, then 150, then back", async () => {
      const { user } = renderApp();
      await user.click(simpleSwitch());
      expect(simpleSwitch()).toHaveAttribute("aria-pressed", "true");
      expect(html).toHaveAttribute("data-view", "simple");
      expect(html.style.fontSize).toBe("125%");
      expect(screen.getByRole("button", { name: "Large text" })).toHaveAttribute("aria-pressed", "true");
      await user.click(screen.getByRole("button", { name: "Largest text" }));
      expect(html.style.fontSize).toBe("150%");
      expect(screen.getByRole("button", { name: "Largest text" })).toHaveAttribute("aria-pressed", "true");
      expect(screen.getByRole("button", { name: "Large text" })).toHaveAttribute("aria-pressed", "false");
      await user.click(simpleSwitch());
      expect(html).not.toHaveAttribute("data-view");
      expect(html.style.fontSize).toBe("");
    });

    it("keeps the choice in memory only: nothing is stored and the address does not change", async () => {
      const before = window.location.href;
      const { user } = renderApp();
      await user.click(simpleSwitch());
      await user.click(screen.getByRole("button", { name: "Largest text" }));
      expect(window.location.href).toBe(before);
      expect(document.cookie).toBe("");
      expect(window.localStorage.length).toBe(0);
      expect(window.sessionStorage.length).toBe(0);
    });
  });

  describe("one phone at a time", () => {
    it("shows the payer's phone first and swaps to the guardian's on request", async () => {
      const { user } = renderApp();
      await user.click(simpleSwitch());
      expect(screen.getByRole("region", { name: "Your phone" })).toBeVisible();
      expect(screen.queryByRole("region", { name: "Family guardian's phone" })).not.toBeInTheDocument();
      await user.click(screen.getByRole("button", { name: "Family guardian's phone" }));
      expect(screen.getByRole("region", { name: "Family guardian's phone" })).toBeVisible();
      expect(screen.queryByRole("region", { name: "Your phone" })).not.toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Family guardian's phone" })).toHaveAttribute("aria-current", "true");
    });

    it("keeps the hidden phone's state, so a payment in progress is still there on return", async () => {
      const { user, fetchStub } = renderApp();
      fetchStub.respond(200, locked({ reason: "A large transfer to a new recipient." }));
      await user.click(simpleSwitch());
      await user.click(presetButton(HIGH_BUTTON));
      await userPhone().findByRole("timer");
      await user.click(screen.getByRole("button", { name: "Family guardian's phone" }));
      expect(within(screen.getByRole("region", { name: "Family guardian's phone" })).getByRole("button", { name: "Block & Report Scam (1930)" })).toBeVisible();
      await user.click(screen.getByRole("button", { name: "Your phone" }));
      expect(userPhone().getByRole("timer")).toBeInTheDocument();
    });

    it("brings both phones back in the Standard view", async () => {
      const { user } = renderApp();
      await user.click(simpleSwitch());
      await user.click(screen.getByRole("button", { name: "Family guardian's phone" }));
      await user.click(simpleSwitch());
      expect(screen.getByRole("region", { name: "Your phone" })).toBeVisible();
      expect(screen.getByRole("region", { name: "Family guardian's phone" })).toBeVisible();
    });
  });

  describe("Block & Report", () => {
    it("stays one tap away on the other payer screens while the payment is held", async () => {
      const { user, fetchStub } = renderApp();
      fetchStub.respond(200, locked());
      await user.click(simpleSwitch());
      await user.click(presetButton(HIGH_BUTTON));
      await userPhone().findByRole("timer");
      await user.click(userPhone().getByRole("button", { name: "Custom payment" }));
      expect(userPhone().getByRole("button", { name: "Block & Report (1930)" })).toBeVisible();
      await user.click(userPhone().getByRole("button", { name: "Saved recipients" }));
      expect(userPhone().getByRole("button", { name: "Block & Report (1930)" })).toBeVisible();
      await user.click(userPhone().getByRole("button", { name: "Pay" }));
      // On the pay screen the one button is the one that was always there.
      expect(userPhone().getAllByRole("button", { name: "Block & Report (1930)" })).toHaveLength(1);
    });

    it("adds no second button in the Standard view", async () => {
      const { user, fetchStub } = renderApp();
      fetchStub.respond(200, locked());
      await user.click(presetButton(HIGH_BUTTON));
      await userPhone().findByRole("timer");
      await user.click(userPhone().getByRole("button", { name: "Custom payment" }));
      expect(userPhone().queryByRole("button", { name: "Block & Report (1930)" })).not.toBeInTheDocument();
    });
  });

  describe("by keyboard alone", () => {
    /** Presses Tab until the focus is on the control with this name, up to `limit` times. */
    async function tabTo(user: ReturnType<typeof renderApp>["user"], name: string, limit = 40) {
      for (let i = 0; i < limit; i++) {
        await user.tab();
        const active = document.activeElement;
        if (active instanceof HTMLElement && (active.getAttribute("aria-label") ?? active.textContent?.trim()) === name) return active;
      }
      throw new Error(`Tab never reached "${name}"`);
    }

    it("starts with a skip link that moves the focus to the main content", async () => {
      const { user } = renderApp();
      await user.tab();
      const skip = screen.getByRole("link", { name: "Skip to the main content" });
      expect(skip).toHaveFocus();
      await user.keyboard("{Enter}");
      expect(screen.getByRole("main")).toHaveFocus();
      expect(window.location.hash).toBe("");
    });

    it("turns on the Simple view, runs the high-risk payment and reaches Block & Report", async () => {
      const { user, fetchStub } = renderApp();
      fetchStub.respond(200, locked());
      await tabTo(user, "Simple view");
      await user.keyboard("{Enter}");
      expect(html).toHaveAttribute("data-view", "simple");
      await tabTo(user, HIGH_BUTTON);
      await user.keyboard("{Enter}");
      await userPhone().findByRole("timer");
      const block = await tabTo(user, "Block & Report (1930)");
      expect(block).toBeVisible();
    });

    it("answers the three questions of the medium-risk payment", async () => {
      const { user, fetchStub } = renderApp();
      fetchStub.respond(200, view("REALITY_CHECK"));
      await user.click(simpleSwitch());
      await tabTo(user, MEDIUM_BUTTON);
      await user.keyboard("{Enter}");
      const dialog = await screen.findByRole("dialog");
      // The first answer button has the focus when a question opens.
      expect(within(dialog).getByRole("button", { name: "Yes" })).toHaveFocus();
      await user.keyboard("{Tab}{Enter}");
      expect(within(dialog).getByText("Question 2 of 3")).toBeInTheDocument();
    });
  });

  describe("read aloud", () => {
    it("is hidden when the browser cannot speak", async () => {
      const { user } = renderApp();
      await user.click(simpleSwitch());
      expect(screen.queryByRole("button", { name: "Read aloud" })).not.toBeInTheDocument();
    });

    it("is off by default and shows no Listen button until it is turned on", async () => {
      stubSpeech();
      const { user } = renderApp();
      await user.click(simpleSwitch());
      expect(screen.getByRole("button", { name: "Read aloud" })).toHaveAttribute("aria-pressed", "false");
      expect(screen.queryByRole("button", { name: "Listen" })).not.toBeInTheDocument();
    });

    it("speaks the status line when Listen is pressed, and never by itself", async () => {
      const { spoken, synth } = stubSpeech();
      const { user } = renderApp();
      await user.click(simpleSwitch());
      await user.click(screen.getByRole("button", { name: "Read aloud" }));
      expect(synth.speak).not.toHaveBeenCalled();
      const listen = userPhone().getByRole("button", { name: "Listen" });
      await user.click(listen);
      expect(spoken).toEqual(["Ready when you are"]);
    });

    it("reads each reality-check question, by keyboard", async () => {
      const { spoken } = stubSpeech();
      const { user, fetchStub } = renderApp();
      fetchStub.respond(200, view("REALITY_CHECK"));
      await user.click(simpleSwitch());
      await user.click(screen.getByRole("button", { name: "Read aloud" }));
      await user.click(presetButton(MEDIUM_BUTTON));
      const dialog = await screen.findByRole("dialog");
      const listen = within(dialog).getByRole("button", { name: "Listen" });
      listen.focus();
      await user.keyboard("{Enter}");
      expect(spoken).toHaveLength(1);
      expect(spoken[0]).toMatch(/^Are you currently on a phone or video call/);
    });

    it("stops speaking and hides Listen when the Simple view is turned off", async () => {
      const { synth } = stubSpeech();
      const { user } = renderApp();
      await user.click(simpleSwitch());
      await user.click(screen.getByRole("button", { name: "Read aloud" }));
      synth.cancel.mockClear();
      await user.click(simpleSwitch());
      expect(synth.cancel).toHaveBeenCalled();
      expect(screen.queryByRole("button", { name: "Listen" })).not.toBeInTheDocument();
    });
  });

  it("does not let a change of view lose the vault that is on screen", async () => {
    const { user, fetchStub } = renderApp();
    fetchStub.respond(200, locked());
    await user.click(presetButton(HIGH_BUTTON));
    await userPhone().findByRole("timer");
    await user.click(simpleSwitch());
    await waitFor(() => expect(userPhone().getByRole("timer")).toBeInTheDocument());
    await act(async () => undefined);
    expect(userPhone().getByText("Your money is safe in the vault")).toBeInTheDocument();
  });
});
